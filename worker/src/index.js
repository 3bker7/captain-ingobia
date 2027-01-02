// Captain Ingobia production API for Cloudflare Workers + D1.
// Single-file ES module, no npm dependencies. The Node/SQLite server remains
// the local-development implementation; this Worker preserves its public API.

export const MIN_CAPTAIN_FARE = 30;
// Explicit operational bounds (M-02): fare/purchase caps are far above
// ordinary orders but keep every stored amount inside exact cent
// precision; promised minutes are a wish, capped at seven days.
export const MAX_MONEY_EGP = 90000000000000;
export const MAX_FARE_EGP = 100000;
export const MAX_PURCHASE_EGP = 1000000;
export const MAX_PROMISED_MINUTES = 10080;
export const FREE_NEGOTIATIONS_PER_DAY = 3;
export const EXTRA_NEGOTIATION_PRICE = 5;
export const REFERRAL_EXEMPT_ORDERS = 15;
export const RANKING_MIN_COMPLETED = 50;
// A captain offer is a real, server-timestamped commitment for ten
// minutes. The countdown is derived only from this stored expiry; it
// never creates urgency copy, paid priority or nearest-first ordering.
export const OFFER_TTL_MINUTES = 10;
export const RIDE_VEHICLE_CAPACITY = { taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 };
export const WASLNY_SAFETY_REASON = 'الموتسيكل في وصلني لنفس النوع فقط: الراكب مع كابتن راجل والراكبة مع كابتن ست';
export const LEGAL_DOCUMENTS={privacy:{version:'2026-12-31.1',updatedAt:'2026-12-31'},customerTerms:{version:'2027-01-02.1',updatedAt:'2027-01-02'},captainGuide:{version:'2027-01-02.3',updatedAt:'2027-01-02'}};
export const COMPLAINT_SLA_HOURS=72;
// Required captain verification set (Node parity): national ID front AND
// back, three selfies (front/left/right), driving + vehicle licences,
// vehicle photo. The legacy single national_id row stays accepted AS the
// front only, so previously approved captains are not broken; the other
// new documents are still required.
export const CAPTAIN_DOCUMENT_TYPES=['national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo'];
export const CAPTAIN_LEGACY_DOCUMENT_TYPES=['national_id'];
export const CAPTAIN_LEGACY_DOCUMENT_ALIASES={national_id:'national_id_front'};
// Optional documents never block verification; profile_photo is shown
// publicly only when approved AND profile_photo_visibility='public'.
export const CAPTAIN_OPTIONAL_DOCUMENT_TYPES=['driver_operation_card','vehicle_operation_permit','profile_photo'];
export const CAPTAIN_ALL_DOCUMENT_TYPES=[...CAPTAIN_DOCUMENT_TYPES,...CAPTAIN_OPTIONAL_DOCUMENT_TYPES,...CAPTAIN_LEGACY_DOCUMENT_TYPES];
export const PROFILE_PHOTO_VISIBILITIES=['public','hidden'];
export function validateProfilePresentationInput(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return{ok:false,code:'profile_presentation_invalid'};
  const patch={};
  for(const[key,item]of Object.entries(value)){
    if(key==='profilePhotoVisibility'){
      if(!PROFILE_PHOTO_VISIBILITIES.includes(item))return{ok:false,code:'profile_presentation_invalid'};
      patch.profilePhotoVisibility=item;
    }else if(key==='avatar3dId'){
      if(item!==null&&(typeof item!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(item)))return{ok:false,code:'profile_presentation_invalid'};
      patch.avatar3dId=item;
    }else return{ok:false,code:'profile_presentation_invalid'};
  }
  if(!Object.keys(patch).length)return{ok:false,code:'profile_presentation_invalid'};
  return{ok:true,patch};
}
export const TRUST_NEW_COMPLETED = 3;
export const TRUST_LIMITED_PURCHASE_EGP = 500;
export const TRUST_INCIDENT_TYPES = ['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'];
export const TRUST_SEVERITIES = ['minor','medium','serious'];

export const RATING_WINDOW_DAYS = 7;
export const RATING_COMMENT_MAX_LENGTH = 500;
export const RATING_TAGS_MAX = 5;
export const RATING_DISPLAY_MIN_COUNT = 3;
export const RATING_ALLOWED_TAGS = ['الالتزام', 'الاحترام', 'سرعة التنفيذ', 'وضوح التفاصيل', 'التعامل الجيد'];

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
export const NOTIFICATION_CATEGORIES = ['orders', 'support', 'account', 'rewards', 'marketing'];
export const NOTIFICATION_ESSENTIAL_CATEGORIES = ['orders', 'account'];
export const NOTIFICATION_QUIET_START_HOUR = 21;
export const NOTIFICATION_QUIET_END_HOUR = 9;
export const NOTIFICATION_BATCH_MINUTES = 15;
export const NOTIFICATION_DAILY_NONESSENTIAL_CAP = 6;
export const NOTIFICATION_ORDER_COALESCE_SECONDS = 60;
export const NOTIFICATION_ORDER_PUSH_CAP = 20;
export const NOTIFICATION_SUPPORT_COALESCE_SECONDS = 60;
export const NOTIFICATION_CRITICAL_ORDER_TITLES = [
  'اكتمل الطلب', 'اتلغى الطلب', 'اتفتح نزاع على طلبك', 'كود التأكيد اتقفل',
  'مراجعة دعم على التسليم', 'موافقة مطلوبة قبل الشراء', 'تم اختيارك لتنفيذ طلب',
  'اتعينت على طلب من خدمة العملاء', 'الكابتن وصل',
];
export const DEFAULT_NOTIFICATION_PREFERENCES = { support: true, rewards: true, marketing: false, quietHours: true };

export function normalizeNotificationPreferences(value) {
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

export function validateNotificationPreferencesInput(value) {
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

export function notificationCategory(title, orderId) {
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

export function notificationQuietEndsAt(now = new Date()) {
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

export function cairoDayStartUtc(now = new Date()) {
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) return null;
  const wall = cairoWallParts(current);
  return cairoWallToUtc(wall.year, wall.month, wall.day, 0).toISOString();
}

export function notificationPushDecision(input = {}) {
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
export function accountSectionsForRole(role) {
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
export function maskPhone(phone) {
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
export function sanitizeMetadata(value, options = {}) {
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
export function sanitizeRasterImageBytes(input, mimeType) {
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
export const EXPORT_DATA_DICTIONARY = {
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
export const EXPORT_EXCLUDED_DETAILS = [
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
export function exportCompletenessMeta(counts, pageSize, capState = null) {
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

export function offerExpiresAt(createdAt) {
  const created = new Date(createdAt);
  if (!createdAt || Number.isNaN(created.getTime())) return null;
  return new Date(created.getTime() + OFFER_TTL_MINUTES * 60000).toISOString();
}
export function isOfferExpired(offer, now = new Date()) {
  if (!offer || offer.status !== 'pending' || !offer.expiresAt) return false;
  const expiry = new Date(offer.expiresAt).getTime();
  const current = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return Number.isFinite(expiry) && Number.isFinite(current) && expiry <= current;
}
export function publicOfferCaptainName(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean)[0] || 'كابتن';
}
// Why a captain can no longer offer on an order, in plain words with no
// pressure and no blame. Null while the order is still open for offers.
// «اتاخد» is said only when another captain is actually executing it;
// a cancelled/completed/disputed order is simply no longer available.
// Either way no negotiation point is spent on a refused offer, and the
// message says so instead of leaving the captain guessing.
export const OFFER_OPEN_STATUSES = ['published', 'offers_available', 'negotiating'];
export const OFFER_TAKEN_STATUSES = ['captain_selected', 'en_route_pickup', 'arrived_pickup',
  'awaiting_price_approval', 'purchased_or_received', 'en_route_customer', 'delivered'];
export function offerUnavailableReason(order, captainId) {
  const status = order?.status || '';
  if (OFFER_OPEN_STATUSES.includes(status)) return null;
  const captain = order?.captain_id ?? order?.captainId ?? null;
  if (OFFER_TAKEN_STATUSES.includes(status) && captain && captain !== captainId) {
    return { code: 'order_taken', message: 'الأوردر ده اتاخد خلاص. ما اتخصمتش نقطة.' };
  }
  return { code: 'order_not_available', message: 'الطلب ده ما بقاش متاح للعروض. ما اتخصمتش نقطة.' };
}

export function ratingDeadline(completedAt) {
  const completed = new Date(completedAt);
  if (!completedAt || Number.isNaN(completed.getTime())) return null;
  return new Date(completed.getTime() + RATING_WINDOW_DAYS * 86400000).toISOString();
}

export function isRatingRevealed(completedAt, ratingsForOrder = 0, now = new Date()) {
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
export const RATING_COMMENT_BLOCKED = [
  'شرموطه', 'قحبه', 'عاهره', 'منيوك', 'متناك', 'خول', 'عرص', 'كسمك', 'كسم',
  'زبي', 'طيز', 'بزاز', 'نيك', 'ابن الكلب', 'يلعن دينك', 'يلعن ابوك',
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'pussy', 'whore',
  'slut', 'nigger', 'motherfucker',
];
export function filterRatingComment(comment) {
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

export function validateRatingInput(input = {}) {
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
export const DEFAULT_FEE_TIERS = [
  { minFare: 30, maxFare: 49, fee: 0 },
  { minFare: 50, maxFare: 100, fee: 10 },
  { minFare: 101, maxFare: 200, fee: 15 },
];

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
export const GENERAL_SETTINGS_CATALOG = [];
export function generalSettingsView(rows) {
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
export function validateGeneralSettingValue(key, value) {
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
export const INCIDENT_SWITCHES = {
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
export function incidentSwitchState(name, row) {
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

export const ORDER_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered', 'completed',
  'cancelled', 'disputed',
];

// Customer-facing stage name for notifications: the recorded server
// status is a key, never copy. Unknown statuses stay unconfirmed
// instead of leaking the raw English key to the customer.
export function orderStageLabel(type, status) {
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
export const CUSTOMER_DECISION_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
];
export const PARTY_CANCELLABLE_STATUSES = [
  ...CUSTOMER_DECISION_STATUSES,
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
];
// Assigned-captain cancel before purchase/pickup/boarding reopens the
// order for new offers instead of killing it; once execution started
// (awaiting_price_approval onward) the captain uses dispute/support.
export const CAPTAIN_REOPEN_STATUSES = [
  'captain_selected', 'en_route_pickup', 'arrived_pickup',
];
export const DISPUTABLE_STATUSES = [
  ...PARTY_CANCELLABLE_STATUSES,
  'purchased_or_received', 'en_route_customer', 'delivered',
];
export function orderTransitionAllowed(action, status) {
  if (action === 'customer_decision') return CUSTOMER_DECISION_STATUSES.includes(status);
  if (action === 'party_cancel') return PARTY_CANCELLABLE_STATUSES.includes(status);
  if (action === 'captain_reopen') return CAPTAIN_REOPEN_STATUSES.includes(status);
  if (action === 'dispute') return DISPUTABLE_STATUSES.includes(status);
  return false;
}
export const ADMIN_REASSIGNABLE_STATUSES = ['captain_selected', 'en_route_pickup', 'arrived_pickup'];
export const ADMIN_CANCELLABLE_STATUSES = [
  'published', 'offers_available', 'negotiating', 'awaiting_customer_approval',
  'captain_selected', 'en_route_pickup', 'arrived_pickup', 'awaiting_price_approval',
  'purchased_or_received', 'en_route_customer', 'delivered',
];
export function adminOrderActionAllowed(action, status) {
  if (action === 'cancel') return ADMIN_CANCELLABLE_STATUSES.includes(status);
  if (action === 'reassign') return ADMIN_REASSIGNABLE_STATUSES.includes(status);
  return false;
}
// Refresh-token transport split (Node parity): browsers only ever receive
// the refresh credential as an HttpOnly cookie, never JSON/localStorage.
// The Android app (Capacitor WebView origin, or a non-browser client with
// no Origin to forge) uses Bearer + Android Keystore storage.
const NATIVE_CLIENT_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
export function isNativeTokenClient(origin, clientHeader) {
  return NATIVE_CLIENT_ORIGINS.has(origin) || (!origin && clientHeader === 'android');
}
function nativeTokenClient(request) {
  return isNativeTokenClient(request.headers.get('Origin'), request.headers.get('x-ingobia-client'));
}
// Rotated-out refresh replay inside this window = concurrent-refresh race
// (retryable 409, session survives); after it = theft, revoke that device
// session only.
const REFRESH_REUSE_GRACE_MS = 60 * 1000;
export const SESSION_IDLE_MS = 1000 * 60 * 60 * 24 * 30;
// Short-lived access credential (Node parity): 15 minutes, silently
// rotated via the HttpOnly refresh cookie / Keystore refresh.
export const ACCESS_TOKEN_MS = 15 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 1000 * 60 * 60 * 24 * 180;
export const REFRESH_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
const NOMINATIM_REVERSE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const NOMINATIM_SEARCH_CACHE_MS = 60 * 60 * 1000;
const NOMINATIM_CACHE_CLEANUP_MS = 5 * 60 * 1000;
const NOMINATIM_CACHE_CLEANUP_BATCH = 500;
const TRUST_ORDER_SUSPENSION_REASON = 'إيقاف مؤقت بعد واقعة ثقة خطيرة مثبتة ومراجعة إدارة';
// Safety-first precautionary hold (Node parity): explicit safety report
// pauses NEW orders 72h before proof; not a ban/trust penalty, repeat
// reports do not extend it, longer suspensions are preserved, and it
// clears when no open safety incident remains after a terminal decision.
const SAFETY_HOLD_REASON = 'إيقاف احتياطي مؤقت عن الطلبات الجديدة بعد بلاغ سلامة، لحد ما الإدارة تراجعه';
const SAFETY_HOLD_HOURS = 72;
function safetyHoldStatements({ reporterId, targetId, complaintId, incidentId, orderId }) {
  const until = new Date(Date.now() + SAFETY_HOLD_HOURS * 3600000).toISOString();
  const now = nowIso();
  return [
    [`UPDATE users SET order_suspended_until=?, suspension_reason=?
      WHERE id=? AND status='active'
        AND NOT (order_suspended_until IS NOT NULL AND order_suspended_until>? AND suspension_reason=?)
        AND (order_suspended_until IS NULL OR order_suspended_until<=?)
        AND NOT EXISTS (SELECT 1 FROM trust_incidents WHERE user_id=? AND type='safety' AND id<>?
          AND ((? IS NOT NULL AND order_id=?) OR (reporter_id=? AND status IN ('rejected','resolved')
            AND created_at>=?)))`,
      [until, SAFETY_HOLD_REASON, targetId, now, SAFETY_HOLD_REASON, until,
        targetId, incidentId, orderId || null, orderId || null, reporterId,
        new Date(Date.now() - 30 * 86400000).toISOString()]],
    [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
      SELECT ?,?,'user',?,'safety_hold_applied',?,?
      WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND suspension_reason=?
        AND order_suspended_until IS NOT NULL AND order_suspended_until>?)`,
      [newId('aud'), reporterId, targetId,
      JSON.stringify({ complaintId, trustIncidentId: incidentId, until }), now,
      targetId, SAFETY_HOLD_REASON, now]],
    [`INSERT INTO notifications(id,user_id,title,body,order_id,created_at)
      SELECT ?,?,?,?,?,?
      WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND suspension_reason=?
        AND order_suspended_until IS NOT NULL AND order_suspended_until>?)`,
      [newId('not'), targetId, 'إيقاف احتياطي مؤقت عن الطلبات الجديدة',
      `${SAFETY_HOLD_REASON}. الإيقاف لحد ${until} أو قرار المراجعة أيهما أقرب، ومش حظر حساب ولا خصم ثقة قبل الإثبات. تقدر ترد وتتظلم من خدمة العملاء داخل حسابك.`,
      orderId || null, now, targetId, SAFETY_HOLD_REASON, now]],
  ];
}
function suspendedAccountMessage(account) {
  const reason = account?.ban_reason || 'سبب غير مسجل';
  const until = account?.ban_until ? ` لحد ${account.ban_until}` : ' من غير تاريخ انتهاء مسجل';
  return `الحساب موقوف${until}. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.`;
}
const NOMINATIM_CACHE_CLEANUP_MAX_BATCHES = 100;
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
const readinessCache = new WeakMap();
// C-11: rankings are public and identical for everyone; 60s cache per
// D1 binding so repeated hits never re-run the aggregation.
const rankingsCache = new WeakMap();
function rankingsCacheFor(db) {
  if (!db || (typeof db !== 'object' && typeof db !== 'function')) return null;
  let entry = rankingsCache.get(db);
  if (!entry) { entry = { captains: null, customers: null }; rankingsCache.set(db, entry); }
  return entry;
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

const SESSION_COOKIE = '__Host-ingobia_session';
const LEGACY_SESSION_COOKIE = 'ingobia_session';
const REFRESH_COOKIE = '__Host-ingobia_refresh';
const LEGACY_REFRESH_COOKIE = 'ingobia_refresh';
export const CAPABILITY_CATALOG = [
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
export const CAPABILITY_KEYS = CAPABILITY_CATALOG.map(([key]) => key);
export const ROLE_CAPABILITY_DEFAULTS = {
  admin: CAPABILITY_KEYS.filter((k) => !['capabilities.manage','system.manage','settings.manage'].includes(k)),
  support: ['dashboard.view','users.view_limited','users.ban','orders.view_limited','orders.manage','complaints.view','complaints.manage','support.view','support.reply','support.assign','support.notes','support.manage','support.contact','support.escalate','team.metrics.view','team.tasks.use','fees.adjust','notifications.send','rank.view','verification.review','documents.view','documents.review','documents.upload'],
  developer: CAPABILITY_KEYS,
};
const SUPPORT_STATUSES = ['open', 'pending', 'assigned', 'waiting_customer', 'waiting_staff', 'resolved', 'closed'];
const SUPPORT_TERMINAL_STATUSES = ['resolved', 'closed'];
const TEAM_TASK_CATEGORIES = ['support', 'orders', 'verification', 'accounting', 'development', 'other'];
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

export const SWITCHABLE_ROLES = ['customer', 'captain', 'admin', 'support', 'developer'];
export const PRIVILEGED_ROLES = ['admin', 'support', 'developer'];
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
export function grantedRoles(user, now = Date.now()) {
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
export function baseRole(user) { return user?.base_role || user?.role || 'customer'; }
// Admin-operations audit (Node parity, 2026-12-31): no self grant/renewal
// of a privileged role; list DTOs never carry raw contact/identity fields.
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

export function effectiveRole(user, sessionRole) {
  if (!user) return null;
  const granted = grantedRoles(user);
  if (SWITCHABLE_ROLES.includes(sessionRole)
    && (sessionRole === baseRole(user) || granted.includes(sessionRole))) return sessionRole;
  return granted.includes(user.active_role) ? user.active_role : baseRole(user);
}
export function withEffectiveRole(user, sessionRole) {
  if (!user) return null;
  const role = effectiveRole(user, sessionRole);
  return { ...user, base_role: baseRole(user), role, active_role: role };
}
export function hasGrantedRole(user, role) {
  return baseRole(user) === role || grantedRoles(user).includes(role);
}
// The base role is always switchable back to, even when a legacy grant
// list contains only the additional roles (Node parity).
export function switchableRoles(user) {
  return [...new Set([baseRole(user), ...grantedRoles(user)])]
    .filter((role) => SWITCHABLE_ROLES.includes(role));
}
// C-13 per-route body caps (Node parity): only raster-image routes may
// carry a base64 image; every other JSON body is small.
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
export const APP_VERSION = '1.3';
export const androidAppConfig = (env = {}) => ({
  latestVersionCode: Number(env.ANDROID_LATEST_VERSION_CODE || 4),
  latestVersionName: env.ANDROID_LATEST_VERSION_NAME || '1.3',
  // Server-decided update floor: only a bundled build below this code is
  // required to update. Default 0 means every update stays optional.
  minimumSupportedVersionCode: Number(env.ANDROID_MIN_SUPPORTED_VERSION_CODE || 0),
  downloadUrl: env.ANDROID_DOWNLOAD_URL || 'https://ingobia.pages.dev/download/captain-ingobia.apk',
});
export const clientUpdateConfig = (env = {}) => ({
  latestVersion: env.APP_VERSION || APP_VERSION,
  // Same floor for web/PWA clients; default keeps updates optional.
  minimumSupportedVersion: env.MIN_SUPPORTED_CLIENT_VERSION || '0.0',
});
export const RATE_LIMITS = {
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
function supportCanAccess(user, thread, staff) {
  if (!thread) return false;
  if (thread.user_id === user.id) return true;
  if (!staff) return false;
  if (user.role === 'support') return !thread.assigned_to || thread.assigned_to === user.id;
  return true;
}
const requestIds = new WeakMap();
const requestEnvs = new WeakMap();
const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const nowIso = () => new Date().toISOString();
// One Arabic search normalization for every role: diacritics/tatweel are
// dropped, hamza/ya/ta-marbuta variants fold together, and Arabic-Indic
// or Persian digits become Latin digits. Search never ranks by distance
// or paid priority; it only matches text the caller is already allowed
// to see (server capability checks still decide that).
export function normalizeArabicSearch(value) {
  return String(value || '').normalize('NFKD').toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/[ئى]/g, 'ي')
    .replace(/ة/g, 'ه').replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
// SQL twin of normalizeArabicSearch for LIKE matching in SQLite/D1.
// Only a plain table.column identifier is accepted, never user input.
export function arabicSearchSql(column) {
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
export function cairoEarningsPeriods(now = new Date()) {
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
export function cairoMonthRange(monthKey) {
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
export function accountingDateRange(from = null, to = null) {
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
export function cairoPeriodBuckets(kind, range = null, now = new Date(), cap = 62) {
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

export function money(value) {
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
export function cairoDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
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
export function validatePin(input, prefix, label, errors) {
  const lat = pinCoordinate(input[`${prefix}Lat`]);
  const lng = pinCoordinate(input[`${prefix}Lng`]);
  const accuracy = pinCoordinate(input[`${prefix}Accuracy`]);
  const confirmed = [true, 1, '1', 'true'].includes(input[`${prefix}PinConfirmed`]);
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000)) errors.push(`دقة موقع ${label} غير صحيحة`);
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
export function collapseSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}
// One contact-phone form for recipient/passenger numbers: Arabic-Indic
// digits, spaces/dashes/parentheses/dots, and +20 / 0020 / bare 20
// spellings and the trunkless 10-digit form (1012345678) all become the
// local 01 form the captain dials. A non-Egyptian
// number keeps its stripped international form for the caller to judge.
export function normalizeContactPhone(value) {
  const raw = String(typeof value === 'string' ? value : '')
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\s().-]/g, '');
  if (!raw) return null;
  const egypt = raw.match(/^(?:\+20|0020|20)(1\d{9})$/) || raw.match(/^0(1\d{9})$/) || raw.match(/^(1[0125]\d{8})$/);
  return egypt ? `0${egypt[1]}` : raw;
}
export function validateSavedAddress(input = {}) {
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
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
async function orderCreationInput(body = {}, headerKey = '') {
  const key = String(body.idempotencyKey || headerKey || '').trim();
  if (key && (key.length < 8 || key.length > 160 || /[\u0000-\u001f\u007f]/.test(key))) {
    throw httpError(422, 'مفتاح منع تكرار إنشاء الطلب غير صحيح', 'order_idempotency_key_invalid');
  }
  const { idempotencyKey: _ignored, ...payload } = body || {};
  return { key: key || null, fingerprint: key ? await sha256Hex(stableStringify(payload)) : null };
}
const CANCELLATION_CATEGORIES = ['changed_mind','wrong_details','captain_delay','customer_unavailable','captain_unavailable','safety','other'];
function cancellationInput(body = {}) {
  // Strict JSON types (Node parity): coerced objects/arrays never cancel.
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
export function validateOrderInput(input = {}, feeTiers = DEFAULT_FEE_TIERS) {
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
  return {
    ok: errors.length === 0, errors, placeName, pickupAddress, dropoffAddress, details, notes, quantity: isRide ? null : quantity, purchaseEstimate, purchaseLimit: purchaseEstimate, proposedFare, promisedMinutes,
    passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone,
    pickupLat: pickupPin.lat, pickupLng: pickupPin.lng, pickupPinConfirmed: pickupPin.pinConfirmed, pickupAccuracy: pickupPin.accuracy,
    dropoffLat: dropoffPin.lat, dropoffLng: dropoffPin.lng, dropoffPinConfirmed: dropoffPin.pinConfirmed, dropoffAccuracy: dropoffPin.accuracy,
    preferredCaptainGender: isRide && vehicleType === 'motorcycle' && passengerGender
        ? passengerGender
        : (['any','male','female'].includes(input.preferredCaptainGender) ? input.preferredCaptainGender : 'any'),
  };
}

// One purchase-limit rule for Node and Worker. A captain may record a
// final purchase only within the customer's original limit, or within a
// higher amount/substitute the customer explicitly approved before the
// purchase. Anything above that, or a different substitute, is only a
// proposal awaiting approval — never a completed purchase.
export function purchaseApprovalDecision(input = {}) {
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

export function feeForFare(fare, tiers = DEFAULT_FEE_TIERS) {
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
export function feeTierUnavailableMessage(fare) {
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
export const CUSTOMER_FEE_FREE_UNDER_EGP = 200;
export const CUSTOMER_FEE_FLAT_EGP = 5;
export const CUSTOMER_FEE_FLAT_UP_TO_EGP = 300;
export const CUSTOMER_FEE_RATE_ABOVE = 0.025;
export const CAPTAIN_DEBT_LIMIT_EGP = 50;
export const CAPTAIN_DEBT_BLOCKED_MESSAGE = 'عليك مبلغ لانجوبيا لازم تسدده الأول عشان تستقبل طلبات جديدة. طلبك اللي شغال هيكمل عادي.';
export function customerFeeForBase(base) {
  const amount = money(base);
  if (amount === null || amount < 0) return null;
  if (amount < CUSTOMER_FEE_FREE_UNDER_EGP) return 0;
  if (amount <= CUSTOMER_FEE_FLAT_UP_TO_EGP) return CUSTOMER_FEE_FLAT_EGP;
  return money(amount * CUSTOMER_FEE_RATE_ABOVE);
}
// Fee base = final captain fare + actual purchase amount at completion;
// before completion the shown estimate uses the expected/limit purchase
// amount. Non-purchase orders have no purchase part.
export function customerFeeBase(fare, purchaseAmount = 0) {
  const f = money(fare); const p = money(purchaseAmount ?? 0);
  if (f === null || p === null || f < 0 || p < 0) return null;
  return money(f + p);
}
export function customerFeeEstimate(fare, purchaseAmount = 0) {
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
export const CUSTOMER_FREE_FEE_ORDERS = 3;
export function customerFeeForOrder(base, priorCompletedOrders = 0) {
  const lawFee = customerFeeForBase(base);
  if (lawFee === null) return null;
  const prior = Number.isInteger(Number(priorCompletedOrders))
    ? Math.max(0, Number(priorCompletedOrders)) : 0;
  const freeApplied = prior < CUSTOMER_FREE_FEE_ORDERS;
  return { base: money(base), lawFee, fee: freeApplied ? 0 : lawFee,
    freeApplied, freeOrdersTotal: CUSTOMER_FREE_FEE_ORDERS,
    freeOrdersRemainingAfter: Math.max(0, CUSTOMER_FREE_FEE_ORDERS - prior - 1) };
}
export const CAPTAIN_DAILY_FREE_FEE_ORDERS = 3;
export function captainDailyFreeFeeState(priorCompletedToday = 0, total = CAPTAIN_DAILY_FREE_FEE_ORDERS) {
  const prior = Number.isInteger(Number(priorCompletedToday))
    ? Math.max(0, Number(priorCompletedToday)) : 0;
  const limit = Number.isInteger(Number(total)) && Number(total) >= 0
    && Number(total) <= CAPTAIN_DAILY_FREE_FEE_ORDERS ? Number(total) : CAPTAIN_DAILY_FREE_FEE_ORDERS;
  return { total: limit, usedToday: Math.min(prior, limit),
    remainingToday: Math.max(0, limit - prior),
    freeApplied: prior < limit, timezone: 'Africa/Cairo' };
}
export function captainDebtState(debt) {
  const amount = money(debt ?? 0);
  const balance = amount === null ? 0 : amount;
  const blocked = balance > CAPTAIN_DEBT_LIMIT_EGP;
  return { debt: balance, limit: CAPTAIN_DEBT_LIMIT_EGP, blocked,
    remainingBeforeBlock: money(Math.max(0, CAPTAIN_DEBT_LIMIT_EGP - balance)),
    message: blocked ? CAPTAIN_DEBT_BLOCKED_MESSAGE : null };
}
export function haversineKm(aLat, aLng, bLat, bLng) {
  const nums = [aLat, aLng, bLat, bLng].map(Number);
  if (nums.some((n) => !Number.isFinite(n)) || nums[0] < -90 || nums[0] > 90 || nums[2] < -90 || nums[2] > 90 || nums[1] < -180 || nums[1] > 180 || nums[3] < -180 || nums[3] > 180) return null;
  const [lat1, lng1, lat2, lng2] = nums;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
export function approximateArea(address, fallback) {
  const parts = String(address || '').split(/[,،]/).map((part) => part.trim()).filter(Boolean)
    .filter((part) => !/^(مصر|egypt)$/i.test(part) && !/^\d+$/.test(part));
  if (parts.length < 3) return fallback;
  const area = parts.slice(-2).map((part) => part.replace(/[0-9٠-٩]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => part && !/(شارع|طريق|ميدان|كوبري|عمارة|برج|شقة|دور|street|road|avenue|building)/i.test(part));
  return area.length ? `منطقة ${area.join('، ')} تقريبًا` : fallback;
}
export function trustIncidentClassification(category = '') {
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

export function trustProbationPolicy(type, severity) {
  const serious = severity === 'serious' || ['theft','fraud','safety'].includes(type);
  if (serious) return { probationDays: 90, restriction: 'orders_paused', pauseDays: 30, scoreCap: 49 };
  if (severity === 'medium') return { probationDays: 30, restriction: 'limited_value', pauseDays: 0, scoreCap: 64 };
  return { probationDays: 14, restriction: 'monitoring', pauseDays: 0, scoreCap: 79 };
}

export function trustProfile(stats = {}, role = 'customer', now = new Date()) {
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


export function publicTrustStats(stats = {}) {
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
export function publicTrustProfile(trust = {}) {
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

export const ACTIVITY_RANK_LEVELS = {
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

export function activityRank(stats = {}, role = 'customer', now = new Date()) {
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

export function captainScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  if (completed < RANKING_MIN_COMPLETED) return null;
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'captain').score;
}

// Captain ranking is a record, never a paid placement: no subscription,
// featured flag, point purchase or fare can move a captain. Eligibility
// stays at 50 effective completed orders (Instinct's proposed 20 was
// rejected); ties resolve by a fixed, disclosed order so two refreshes of
// the same data cannot flip captains.
export function compareCaptainRanking(a = {}, b = {}) {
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
export function publicCaptainRanking(captain = {}) {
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

export function publicCustomerRanking(customer = {}) {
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

export function customerScore(stats = {}) {
  const completed = Number(stats.roleCompletedOrders ?? stats.customerCompletedOrders ?? stats.completedOrders ?? 0);
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'customer').score ?? 0;
}

// Explicit origins only: no wildcard/preview-subdomain trust. Extra exact
// origins go in CORS_ALLOWED_ORIGINS. https://localhost +
// capacitor://localhost are Capacitor WebView origins (Bearer auth);
// http://localhost:* only outside production.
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
export function allowedCorsOrigin(origin, env = {}) {
  if (!origin || !isExactOrigin(origin)) return null;
  if (EXPLICIT_CORS_ORIGINS.has(origin)) return origin;
  const configured = String(env.CORS_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (configured.includes(origin)) return origin;
  const environment = String(env.ENVIRONMENT || env.NODE_ENV || 'production').toLowerCase();
  if (['development', 'dev', 'test', 'local'].includes(environment)) {
    const url = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(url.hostname)
      && ['http:', 'https:'].includes(url.protocol)) return origin;
  }
  return null;
}
export function mutationOriginAllowed(method, pathname, origin, env = {}) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
  if (!origin) return true;
  if (/^\/api\/webhooks\//.test(pathname)) return true;
  return Boolean(allowedCorsOrigin(origin, env));
}
const CORS_ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const CORS_ALLOWED_HEADERS = ['content-type', 'authorization', 'x-request-id', 'idempotency-key', 'x-ingobia-client'];
// A preflight is only honoured for the exact methods/headers the API
// actually serves; anything else (TRACE, CONNECT, custom headers) is
// rejected instead of answered with a blanket 204.
export function validatePreflight(requestMethod, requestHeaders) {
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
// countable without identifying a user/order/device. Node parity.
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
export function sanitizeOperationalCode(value, fallback = 'internal_error') {
  const code = String(value || '');
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(code) ? code : fallback;
}
export function sanitizeOperationalPath(pathname) {
  const clean = String(pathname || '/').split('?')[0].slice(0, 300);
  return clean.split('/').map((segment) => {
    if (!segment) return segment;
    if (/^[a-z][a-z0-9-]{0,40}$/.test(segment)) return segment;
    return ':id';
  }).join('/').slice(0, 160) || '/';
}
export function operationalLog(level, event, fields = {}) {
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


const encoder = new TextEncoder();
const bytesToHex = (bytes) => [...new Uint8Array(bytes)]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
const hexToBytes = (hex) => Uint8Array.from(
  String(hex).match(/.{1,2}/g)?.map((part) => parseInt(part, 16)) || [],
);
function base64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export async function sha256Hex(value) {
  return bytesToHex(await crypto.subtle.digest('SHA-256', encoder.encode(String(value))));
}
async function ledgerMetadataJson(metadata = {}) {
  const { idempotencyKey, ...rest } = metadata || {};
  return JSON.stringify(sanitizeMetadata({
    ...rest,
    ...(idempotencyKey ? { idempotencyKeyHash: await sha256Hex(idempotencyKey) } : {}),
  }));
}
async function ledgerIdempotencyReference(prefix, key) {
  return `${prefix}:${await sha256Hex(key)}`;
}
async function findLedgerByIdempotencyKey(db, prefix, key) {
  return db.one('SELECT * FROM ledger WHERE reference IN (?,?)',
    await ledgerIdempotencyReference(prefix, key), `${prefix}:${key}`);
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100_000;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256,
  );
  return `pbkdf2-sha256:${iterations}:${bytesToHex(salt)}:${bytesToHex(bits)}`;
}
export async function verifyPassword(password, stored) {
  const [scheme, iterationsText, saltHex, expectedHex] = String(stored || '').split(':');
  if (scheme !== 'pbkdf2-sha256' || !saltHex || !expectedHex) return false;
  const iterations = Number(iterationsText);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations }, key, 256,
  );
  const actual = new Uint8Array(bits);
  const expected = hexToBytes(expectedHex);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
// C-18 bounds: a hanging JWKS endpoint must not hang sign-in, an unknown
// kid must not force an upstream fetch per attempt, and stale keys are
// only a bounded outage bridge, never an indefinite trust extension.
export const JWKS_FETCH_TIMEOUT_MS = 5000;
export const JWKS_FORCE_COOLDOWN_MS = 60 * 1000;
export const JWKS_NEGATIVE_CACHE_MS = 60 * 1000;
export const JWKS_STALE_MAX_MS = 24 * 60 * 60 * 1000;
const JWKS_MAX_AGE_CAP_SECONDS = 6 * 60 * 60;
let firebaseJwksCache = { keys: null, expiresAt: 0, fetchedAt: 0 };
let firebaseJwksInFlight = null;
let firebaseJwksLastForceAt = 0;
const firebaseJwksNegativeKids = new Map();
export function resetJwksCacheForTests() {
  firebaseJwksCache = { keys: null, expiresAt: 0, fetchedAt: 0 };
  firebaseJwksInFlight = null;
  firebaseJwksLastForceAt = 0;
  firebaseJwksNegativeKids.clear();
  firebaseKeyCache.clear();
}
const firebaseKeyCache = new Map();
function googleAuthError(message = 'تعذر التحقق من حساب Google') {
  const error = httpError(401, message);
  error.code = 'invalid_google_token';
  return error;
}
function decodeJwtJson(segment) {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))));
  } catch { throw googleAuthError(); }
}
function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
async function fetchFirebaseJwks(fetchImpl = fetch, { force = false, nowMs = Date.now() } = {}) {
  if (!force && firebaseJwksCache.keys && nowMs < firebaseJwksCache.expiresAt) return firebaseJwksCache.keys;
  if (firebaseJwksInFlight) return firebaseJwksInFlight;
  firebaseJwksInFlight = (async () => {
    let response; let body;
    try {
      response = await fetchImpl(FIREBASE_JWKS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('jwks_http_error');
      body = await response.json();
      if (!Array.isArray(body.keys)) throw new Error('jwks_invalid');
    } catch {
      // Stale Google signing keys bridge a transient JWKS outage only
      // within a hard age bound; signature/claims are still fully verified.
      if (firebaseJwksCache.keys && nowMs - firebaseJwksCache.fetchedAt < JWKS_STALE_MAX_MS) return firebaseJwksCache.keys;
      const error = googleAuthError('تعذر التحقق من حساب Google الآن');
      error.status = 503; error.code = 'google_backend_unavailable'; throw error;
    }
    const maxAge = Number(String(response.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
    const ttlSeconds = Math.min(JWKS_MAX_AGE_CAP_SECONDS, Math.max(60, maxAge));
    firebaseJwksCache = { keys: body.keys, expiresAt: nowMs + ttlSeconds * 1000, fetchedAt: nowMs };
    return body.keys;
  })().finally(() => { firebaseJwksInFlight = null; });
  return firebaseJwksInFlight;
}
export async function verifyFirebaseGoogleIdToken(idToken, options = {}) {
  const projectId = options.projectId || 'captain-ingobia';
  const nowMs = options.nowMs ?? Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw googleAuthError();
  const header = decodeJwtJson(parts[0]);
  const payload = decodeJwtJson(parts[1]);
  if (!header || typeof header !== 'object' || Array.isArray(header)
    || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw googleAuthError();
  if (header.alg !== 'RS256' || !header.kid) throw googleAuthError();
  if (payload.aud !== projectId) throw googleAuthError();
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw googleAuthError();
  if (!payload.sub || typeof payload.sub !== 'string') throw googleAuthError();
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) throw googleAuthError('انتهت جلسة Google، حاول مرة أخرى');
  if (!Number.isFinite(payload.iat) || payload.iat > nowSeconds + 60) throw googleAuthError();
  if (!Number.isFinite(payload.auth_time) || payload.auth_time > nowSeconds + 60) throw googleAuthError();
  if (payload.firebase?.sign_in_provider !== 'google.com') throw googleAuthError();
  const email = String(payload.email || '').trim().toLowerCase();
  let keys = options.jwks || await fetchFirebaseJwks(options.fetchImpl, { nowMs });
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk && !options.jwks) {
    // Key rotation: refresh once instead of rejecting a valid new token,
    // but bounded (C-18): a kid already proven unknown is negative-cached
    // and forced refreshes are cooled down, so random-kid floods cannot
    // turn into an upstream fetch per attempt.
    const negativeUntil = firebaseJwksNegativeKids.get(header.kid) || 0;
    if (negativeUntil <= nowMs && nowMs - firebaseJwksLastForceAt >= JWKS_FORCE_COOLDOWN_MS) {
      firebaseJwksLastForceAt = nowMs;
      keys = await fetchFirebaseJwks(options.fetchImpl, { force: true, nowMs });
      jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
    }
    if (!jwk) {
      if (firebaseJwksNegativeKids.size >= 256) firebaseJwksNegativeKids.clear();
      firebaseJwksNegativeKids.set(header.kid, nowMs + JWKS_NEGATIVE_CACHE_MS);
    }
  }
  if (!jwk) throw googleAuthError();
  let valid = false;
  try {
    let publicKey = firebaseKeyCache.get(header.kid);
    if (!publicKey) {
      publicKey = await crypto.subtle.importKey(
        'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
      );
      if (firebaseKeyCache.size > 8) firebaseKeyCache.clear();
      firebaseKeyCache.set(header.kid, publicKey);
    }
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', publicKey, base64UrlToBytes(parts[2]),
      encoder.encode(`${parts[0]}.${parts[1]}`),
    );
  } catch { valid = false; }
  if (!valid) throw googleAuthError();
  // Specific only after the signature proves these claims are Google's:
  // a forged token must not be able to elicit an account-state answer.
  if (!email || payload.email_verified !== true) {
    const error = googleAuthError('بريد Google ده مش موثّق. وثّقه أو جرّب حساب Google تاني.');
    error.code = 'google_email_unverified';
    throw error;
  }
  return {
    subject: payload.sub, email,
    // auth_time (seconds): step-up requires a recent Google sign-in,
    // not merely an unexpired token from an old Firebase session.
    authTime: payload.auth_time,
    name: String(payload.name || '').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
}

// Provider boundaries mirror src/providers.js. FCM HTTP v1 is implemented;
// it still never reports sent until Google accepts a message.
const cleanProviderValue = (value) => String(value || '').trim();
export function providerStatus(env = {}) {
  const paymentProvider = cleanProviderValue(env.PAYMENT_PROVIDER).toLowerCase() || null;
  const paymentConfigured = Boolean(paymentProvider && cleanProviderValue(env.PAYMENT_API_KEY)
    && cleanProviderValue(env.PAYMENT_WEBHOOK_SECRET));
  const phoneProvider = cleanProviderValue(env.PHONE_VERIFICATION_PROVIDER || env.SMS_PROVIDER).toLowerCase() || null;
  const phoneConfigured = Boolean(phoneProvider
    && cleanProviderValue(env.PHONE_VERIFICATION_API_KEY || env.SMS_API_KEY)
    && cleanProviderValue(env.PHONE_VERIFICATION_SENDER_ID || env.SMS_SENDER_ID));
  const fcmProjectId = cleanProviderValue(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID) || null;
  const pushConfigured = Boolean(fcmProjectId && cleanProviderValue(env.FCM_SERVICE_ACCOUNT_EMAIL)
    && cleanProviderValue(env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY));
  return {
    payment: { provider: paymentProvider, configured: paymentConfigured,
      credentialsConfigured: paymentConfigured, adapterImplemented: false,
      checkoutAvailable: false, webhookVerificationAvailable: paymentConfigured,
      mode: paymentConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      currency: cleanProviderValue(env.PAYMENT_CURRENCY || 'EGP').toUpperCase(),
      webhookPath: paymentProvider ? `/api/webhooks/payment/${paymentProvider}` : null },
    phoneVerification: { provider: phoneProvider, configured: phoneConfigured,
      credentialsConfigured: phoneConfigured, adapterImplemented: false, sendAvailable: false,
      mode: phoneConfigured ? 'provider_pending_adapter' : 'manual_admin_fallback',
      required: ['1','true','yes','on'].includes(cleanProviderValue(env.REQUIRE_PHONE_VERIFICATION).toLowerCase()),
      codeTtlSeconds: Math.min(900, Math.max(120, Number(env.PHONE_VERIFICATION_TTL_SECONDS || 600) || 600)),
      maxAttempts: Math.min(10, Math.max(3, Number(env.PHONE_VERIFICATION_MAX_ATTEMPTS || 5) || 5)) },
    push: { provider: 'fcm', projectId: fcmProjectId, configured: pushConfigured,
      credentialsConfigured: pushConfigured, adapterImplemented: true,
      deliveryAvailable: pushConfigured, mode: pushConfigured ? 'fcm_http_v1' : 'in_app_notifications_only',
      api: 'fcm-http-v1' },
  };
}
export function normalizeEgyptPhone(value) {
  let phone = cleanProviderValue(value).replace(/[\s().-]/g, '');
  if (phone.startsWith('0020')) phone = `+20${phone.slice(4)}`;
  else if (/^01\d{9}$/.test(phone)) phone = `+20${phone.slice(1)}`;
  else if (/^1[0125]\d{8}$/.test(phone)) phone = `+20${phone}`;
  else if (/^201\d{9}$/.test(phone)) phone = `+${phone}`;
  return /^\+20(10|11|12|15)\d{8}$/.test(phone) ? phone : null;
}
export const latinDigits = (value) => String(value || '')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
export function normalizeAccountPhone(value) {
  const raw = latinDigits(value).trim().replace(/[\s().-]/g, '');
  const egypt = normalizeEgyptPhone(raw);
  if (egypt) return egypt;
  const international = raw.startsWith('00') ? `+${raw.slice(2)}` : raw;
  return /^\+?\d{10,15}$/.test(international) ? international.replace(/^\+/, '') : null;
}
export function accountPhoneVariants(value) {
  const canonical = normalizeAccountPhone(value);
  if (!canonical) return [];
  const variants = new Set([canonical, latinDigits(value).trim().replace(/[\s().-]/g, '')]);
  if (/^\+20(10|11|12|15)\d{8}$/.test(canonical)) {
    variants.add(`0${canonical.slice(3)}`); variants.add(canonical.slice(1)); variants.add(canonical.slice(3));
    variants.add(`00${canonical.slice(1)}`); variants.add(canonical);
  } else {
    variants.add(`+${canonical}`); variants.add(`00${canonical}`);
  }
  return [...variants].filter(Boolean);
}
export function normalizedEmailVariant(value) {
  const email = String(value || '').trim().toLowerCase();
  const match = email.match(/^([^@]+)@(gmail\.com|googlemail\.com)$/);
  if (!match) return email || null;
  return `${match[1].split('+')[0].replace(/\./g, '')}@gmail.com`;
}
// Login rate-limit identity (Node parity): every spelling of the same
// account lands in ONE bucket, or rotating spellings multiplies the limit.
export function normalizeLoginIdentity(value) {
  const identifier = latinDigits(value).trim();
  if (identifier.includes('@')) return `email:${normalizedEmailVariant(identifier) || identifier.toLowerCase()}`;
  const phone = normalizeAccountPhone(identifier);
  if (phone) return `phone:${phone}`;
  return `id:${identifier.toLowerCase().replace(/[\s().-]/g, '')}`;
}
export async function verifyHmacWebhook({ rawBody, signature, timestamp, secret, nowSeconds, toleranceSeconds = 300 }) {
  const ts = Number(timestamp); const now = Number(nowSeconds || Math.floor(Date.now() / 1000));
  const provided = cleanProviderValue(signature).replace(/^sha256=/i, '').toLowerCase();
  if (!secret || !Number.isInteger(ts) || Math.abs(now - ts) > toleranceSeconds || !/^[a-f0-9]{64}$/.test(provided)) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = bytesToHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${ts}.${rawBody}`)));
  let diff = provided.length ^ expected.length;
  for (let i = 0; i < Math.min(provided.length, expected.length); i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
export function normalizePaymentWebhookEvent(payload = {}) {
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const rawStatus = cleanProviderValue(data.status || payload.status).toLowerCase();
  const status = ['paid','succeeded','success','confirmed','completed'].includes(rawStatus) ? 'confirmed'
    : ['expired','expiry'].includes(rawStatus) ? 'expired'
      : ['failed','failure','declined'].includes(rawStatus) ? 'failed'
        : ['refunded','refund','refund_succeeded'].includes(rawStatus) ? 'refunded'
          : ['disputed','dispute','chargeback','chargeback_opened'].includes(rawStatus) ? 'disputed'
            : ['cancelled','canceled','rejected'].includes(rawStatus) ? 'rejected'
              : ['pending','processing','authorized'].includes(rawStatus) ? 'pending' : null;
  const amount = Number(data.amount ?? payload.amount);
  return { eventId: cleanProviderValue(payload.id || payload.eventId || data.eventId) || null,
    type: cleanProviderValue(payload.type || payload.eventType || 'payment.updated') || 'payment.updated',
    purchaseId: cleanProviderValue(data.purchaseId || data.merchantReference || payload.purchaseId) || null,
    providerCheckoutId: cleanProviderValue(data.providerCheckoutId || data.checkoutId || data.transactionId) || null,
    amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null,
    currency: cleanProviderValue(data.currency || payload.currency || 'EGP').toUpperCase(), status };
}
export async function validatePushDevice(input = {}) {
  const token = cleanProviderValue(input.token);
  const platform = cleanProviderValue(input.platform || 'android').toLowerCase();
  if (token.length < 20 || token.length > 4096 || /\s/.test(token)) return { ok: false, error: 'رمز جهاز الإشعارات غير صحيح' };
  if (!['android','ios','web'].includes(platform)) return { ok: false, error: 'منصة جهاز الإشعارات غير صحيحة' };
  return { ok: true, token, platform, tokenHash: await sha256Hex(`:${token}`) };
}

// Privacy: lock-screen/FCM payload is always generic. Sensitive title/body,
// orderId and notificationId stay in the authenticated in-app inbox only.
// A category-only tag/collapse key replaces the previous generic alert of
// the same category instead of stacking duplicates (including an ambiguous
// retry after FCM accepted but the local sent-update was lost).
export function buildFcmHttpV1Message({ token, category }) {
  const safeCategory = NOTIFICATION_CATEGORIES.includes(category) ? category : 'account';
  const collapseKey = `ingobia-${safeCategory}`;
  const channelId = `ingobia_${safeCategory}`;
  const urgent = safeCategory === 'orders';
  return { message: {
    token,
    notification: { title: 'انجوبيا', body: 'عندك تحديث جديد. افتح انجوبيا للتفاصيل.' },
    data: { type: 'update', category: safeCategory },
    android: { priority: urgent ? 'high' : 'normal', collapse_key: collapseKey, notification: {
      channel_id: channelId, icon: 'ic_stat_ingobia', color: '#0F766E',
      visibility: 'PRIVATE', tag: collapseKey,
    } },
    apns: { headers: { 'apns-priority': urgent ? '10' : '5', 'apns-collapse-id': collapseKey } },
  } };
}

function fcmDeliveryError(message, { status = null, code = 'fcm_send_failed', retryAfterSeconds = null } = {}) {
  const error = new Error(message);
  error.name = 'FcmDeliveryError'; error.status = status; error.code = code;
  error.retryAfterSeconds = retryAfterSeconds;
  error.invalidToken = code === 'UNREGISTERED';
  error.retryable = status === 429 || status >= 500 || code === 'QUOTA_EXCEEDED' || code === 'UNAVAILABLE';
  return error;
}
function parseRetryAfter(value, nowMs = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, Math.ceil((when - nowMs) / 1000)) : null;
}
function fcmErrorCode(payload, status) {
  const details = payload?.error?.details;
  if (Array.isArray(details)) {
    const found = details.find((item) => item?.errorCode);
    if (found?.errorCode) return String(found.errorCode);
  }
  return String(payload?.error?.status || `HTTP_${status || 'NETWORK'}`);
}
function privateKeyBytes(value) {
  const pem = cleanProviderValue(value).replace(/\\n/g, '\n');
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '').replace(/\s/g, '');
  if (!body) throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' });
  try { return Uint8Array.from(atob(body), (c) => c.charCodeAt(0)); }
  catch { throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' }); }
}

/**
 * Real FCM HTTP v1 sender for Workers. Secrets come only from env bindings;
 * the private key is used in-memory to sign the OAuth JWT assertion and is
 * never returned or logged. fetchImpl/now are injectable for tests.
 */
// C-18: every upstream call is time-bounded so a hanging OAuth/FCM
// endpoint cannot stall the Worker/outbox indefinitely.
export const FCM_UPSTREAM_TIMEOUT_MS = 10000;
export function createFcmPushAdapter(env = {}, { fetchImpl = fetch, now = () => Date.now(), timeoutMs = FCM_UPSTREAM_TIMEOUT_MS } = {}) {
  const upstreamTimeoutMs = Math.min(30000, Math.max(1000, Number(timeoutMs) || FCM_UPSTREAM_TIMEOUT_MS));
  const projectId = cleanProviderValue(env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID);
  const clientEmail = cleanProviderValue(env.FCM_SERVICE_ACCOUNT_EMAIL);
  const privateKey = env.FCM_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!projectId || !clientEmail || !cleanProviderValue(privateKey)) {
    const error = new Error('push provider is not configured');
    error.code = 'provider_not_configured'; throw error;
  }
  let cachedToken = null; let cachedTokenExpiresAt = 0; let tokenRequest = null;
  async function accessToken() {
    if (cachedToken && cachedTokenExpiresAt - now() > 60_000) return cachedToken;
    if (tokenRequest) return tokenRequest;
    tokenRequest = (async () => {
      const iat = Math.floor(now() / 1000);
      const header = base64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
      const claims = base64Url(encoder.encode(JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
      })));
      const unsigned = `${header}.${claims}`;
      let signature;
      try {
        const key = await crypto.subtle.importKey('pkcs8', privateKeyBytes(privateKey),
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
        signature = base64Url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned)));
      } catch (error) {
        if (error?.code === 'FCM_INVALID_PRIVATE_KEY') throw error;
        throw fcmDeliveryError('FCM service-account private key is invalid', { code: 'FCM_INVALID_PRIVATE_KEY' });
      }
      const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        signal: AbortSignal.timeout(upstreamTimeoutMs),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${unsigned}.${signature}`,
        }).toString(),
      }).catch(() => { throw fcmDeliveryError('FCM OAuth request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token) {
        throw fcmDeliveryError('FCM OAuth token exchange failed', {
          status: response.status, code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      cachedToken = payload.access_token;
      cachedTokenExpiresAt = now() + Math.max(60, Number(payload.expires_in || 3600)) * 1000;
      return cachedToken;
    })();
    try { return await tokenRequest; } finally { tokenRequest = null; }
  }
  return {
    async send(input = {}) {
      const access = await accessToken();
      const response = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
        { method: 'POST',
          signal: AbortSignal.timeout(upstreamTimeoutMs),
          headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(buildFcmHttpV1Message(input)) },
      ).catch(() => { throw fcmDeliveryError('FCM send request failed', { code: 'UNAVAILABLE' }); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.name) {
        throw fcmDeliveryError('FCM rejected the notification', {
          status: response.status, code: fcmErrorCode(payload, response.status),
          retryAfterSeconds: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
        });
      }
      return { providerMessageId: payload.name, status: 'sent' };
    },
  };
}

// Internal operational alert: in-app notification to active
// admin/developer accounts only (base or unexpired granted role), with a
// generic body — no error text, ids, or user data. Deduped through the
// audit log so a failing minute-cron cannot spam the inbox; there is no
// external webhook (that would need a secret this code does not hold).
async function alertOperationalFailure(env, { entity, entityId, action, code, dedupeMs = 60 * 60 * 1000, body }) {
  try {
    const db = new Db(env.DB);
    const since = new Date(Date.now() - dedupeMs).toISOString();
    const recent = await db.one(`SELECT id FROM audit_log WHERE entity=? AND entity_id=? AND action=?
      AND created_at>? ORDER BY created_at DESC LIMIT 1`, entity, entityId, action, since);
    if (recent) return { alerted: false, deduped: true };
    await db.run('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      newId('aud'), null, entity, entityId, action,
      JSON.stringify(sanitizeMetadata({ code: sanitizeOperationalCode(code) })), nowIso());
    const recipients = await db.all(`SELECT id FROM users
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
    const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
    for (const recipient of recipients) {
      await ctx.notify(recipient.id, OPERATIONAL_ALERT_TITLE,
        body || 'في مهمة تشغيل فشلت واتسجلت للمراجعة. افتح لوحة الإدارة وحالة الخدمات.');
    }
    return { alerted: recipients.length > 0, recipients: recipients.length };
  } catch (alertError) {
    operationalLog('error', 'operational_alert_failed', { code: alertError?.code || 'operational_alert_failed' });
    return { alerted: false, deduped: false };
  }
}
// Scheduled work logs outcome + duration + whitelisted counts, alerts
// internally on failure, and rethrows — the scheduled() caller collects
// every task's failure and surfaces it instead of swallowing it.
export async function runOperationalTask(env, task, fn) {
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
    await alertOperationalFailure(env, { entity: 'operational_task',
      entityId: sanitizeOperationalCode(task, 'scheduled_task'), action: 'operational_alert', code });
    throw error;
  }
}

export async function processObservabilityInvariants(env = {}, nowMs = Date.now()) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const metrics = observabilityMetrics(
    await db.one(OBSERVABILITY_INVARIANT_SQL, ...observabilityParams(nowMs)));
  const violations = observabilityViolations(metrics);
  operationalLog(violations.length ? 'error' : 'info', 'observability_invariants',
    { ...metrics, violations: violations.length, code: violations[0] || 'invariants_ok' });
  for (const code of violations) {
    await alertOperationalFailure(env, { entity: 'observability_invariant', entityId: code,
      action: 'observability_alert', code,
      body: `ثابت مراقبة اتكسر: ${code}. افتح لوحة الإدارة وحالة الخدمات وراجع آخر قياس. مفيش بيانات مستخدم في التنبيه.` });
  }
  return { metrics, violations };
}

export async function processNominatimCacheCleanup(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  return ctx.cleanupExpiredNominatimCache(true);
}

export async function processPointPurchaseExpiry(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  return ctx.expirePointPurchases();
}

export async function processOfferExpiry(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  const expiredOffers = await ctx.expirePendingOffers();
  const codes = await db.run(`UPDATE delivery_confirmation_codes SET status='expired', updated_at=?
    WHERE rowid IN (SELECT rowid FROM delivery_confirmation_codes
      WHERE status='active' AND expires_at<=? LIMIT 500)`, nowIso(), nowIso());
  return { expiredOffers, expiredDeliveryCodes: changesOf(codes) };
}

export // Unregister/logout/cap-prune/provider-invalid deletes the push token
// row itself (token + hash), not merely status='disabled' (Node parity).
// Queued deliveries are cancelled and historical deliveries detached.
function pushDeviceDeletionStatements(deviceId, userId, lastError = 'device_unregistered') {
  // Ownership guard on every statement; a rebound token can still be
  // referenced by the prior owner's queued deliveries, so cancellation
  // and detachment cover every row pointing at the deleted device.
  const owned = 'EXISTS (SELECT 1 FROM push_devices WHERE id=? AND user_id=?)';
  return [
    [`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
      last_error=?, updated_at=? WHERE device_id=?
      AND status IN ('pending','pending_provider') AND ${owned}`,
      [lastError, nowIso(), deviceId, deviceId, userId]],
    [`UPDATE notification_deliveries SET device_id=NULL, provider_message_id=NULL
      WHERE device_id=? AND ${owned}`, [deviceId, deviceId, userId]],
    ['DELETE FROM push_devices WHERE id=? AND user_id=?', [deviceId, userId]],
  ];
}
export async function processNotificationDeliveries(env = {}, { fetchImpl = fetch, limit = 50 } = {}) {
  const status = providerStatus(env).push;
  const result = { configured: status.configured, claimed: 0, sent: 0, failed: 0, invalidToken: 0 };
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const switchRow = await db.one(
    'SELECT value,updated_by,updated_at FROM system_settings WHERE key=?',
    INCIDENT_SWITCHES.notifications.key);
  if (incidentSwitchState('notifications', switchRow).paused) return { ...result, paused: true };
  if (!status.configured) return result;
  const adapter = createFcmPushAdapter(env, { fetchImpl });
  const maxAttempts = Math.min(10, Math.max(1, Number(env.FCM_MAX_ATTEMPTS || 5) || 5));
  const rows = await db.all(`SELECT d.*, p.token, p.platform, n.title AS notification_title,
      n.category AS notification_category, u.notification_preferences
    FROM notification_deliveries d
    JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
    JOIN push_devices p ON p.id=d.device_id AND p.status='active' AND d.user_id=p.user_id
    LEFT JOIN users u ON u.id=d.user_id
    WHERE d.channel='fcm' AND d.status IN ('pending','pending_provider')
      AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=?)
    ORDER BY d.created_at ASC LIMIT ?`, nowIso(), Math.min(200, Math.max(1, Number(limit) || 50)));
  for (const row of rows) {
    // Send-time preference re-check (Node parity): opt-out/quiet-hours
    // changes after queueing or manual retry still govern the device
    // push; deferred non-essential bursts batch per device after the
    // first send in the window. In-app rows always remain.
    const category = row.notification_category || 'account';
    const preferences = normalizeNotificationPreferences(row.notification_preferences);
    let hold = null;
    if (['support', 'rewards', 'marketing'].includes(category) && !preferences[category]) {
      hold = { status: 'suppressed', nextAttemptAt: null, lastError: 'opt_out' };
    } else if (['rewards', 'marketing'].includes(category) && preferences.quietHours) {
      const quietEndsAt = notificationQuietEndsAt(new Date());
      if (quietEndsAt) {
        hold = { status: 'pending_provider', nextAttemptAt: quietEndsAt, lastError: 'quiet_hours' };
      }
    }
    if (!hold && ['rewards', 'marketing'].includes(category)) {
      const threshold = new Date(Date.now()
        - NOTIFICATION_BATCH_MINUTES * 60000).toISOString();
      const recentSent = await db.one(`SELECT d.id FROM notification_deliveries d
        JOIN notifications n ON n.id=d.notification_id
        WHERE d.device_id=? AND d.notification_id<>? AND d.status='sent'
          AND n.category IN ('rewards','marketing') AND d.updated_at>?
        LIMIT 1`, row.device_id, row.notification_id, threshold);
      if (recentSent) hold = { status: 'batched', nextAttemptAt: null, lastError: 'batch_window' };
    }
    if (!hold && Number(row.attempts || 0) >= maxAttempts) {
      hold = { status: 'failed', nextAttemptAt: null, lastError: 'attempts_exhausted' };
    }
    if (hold) {
      const held = await db.run(`UPDATE notification_deliveries
        SET status=?, next_attempt_at=?, last_error=?, updated_at=?
        WHERE id=? AND status IN ('pending','pending_provider')
          AND (next_attempt_at IS NULL OR next_attempt_at<=?)`,
        hold.status, hold.nextAttemptAt, hold.lastError, nowIso(), row.id, nowIso());
      if (changesOf(held) && hold.status === 'failed') {
        result.failed += 1;
        if (row.notification_title !== OPERATIONAL_ALERT_TITLE) {
          await alertOperationalFailure(env, { entity: 'notification_delivery', entityId: row.id,
            action: 'fcm_failed_alert', code: hold.lastError, dedupeMs: 0,
            body: 'في إشعار فشل إرساله بعد كل المحاولات. افتح حالة الخدمات في الإدارة لإعادة إرساله بصلاحية إدارة الإشعارات.' });
        }
      }
      continue;
    }
    const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const claimed = await db.run(`UPDATE notification_deliveries
      SET attempts=attempts+1, next_attempt_at=?, updated_at=?
      WHERE id=? AND status IN ('pending','pending_provider')
        AND (next_attempt_at IS NULL OR next_attempt_at<=?)
        AND EXISTS (SELECT 1 FROM push_devices p WHERE p.id=notification_deliveries.device_id AND p.status='active' AND notification_deliveries.user_id=p.user_id)
        AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=notification_deliveries.notification_id AND n.user_id=notification_deliveries.user_id)`, leaseUntil, nowIso(), row.id, nowIso());
    if (!changesOf(claimed)) continue;
    result.claimed += 1;
    const attempt = Number(row.attempts || 0) + 1;
    try {
      const sent = await adapter.send({
        token: row.token, platform: row.platform, category, data: { type: 'update', category },
        idempotencyKey: row.id,
      });
      await db.run(`UPDATE notification_deliveries SET status='sent', provider_message_id=?,
        next_attempt_at=NULL, last_error=NULL, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
        sent.providerMessageId || null, nowIso(), row.id, row.user_id);
      await db.run('UPDATE push_devices SET last_seen_at=?, updated_at=? WHERE id=? AND user_id=?', nowIso(), nowIso(), row.device_id, row.user_id);
      result.sent += 1;
    } catch (error) {
      const code = String(error?.code || 'fcm_send_failed').slice(0, 120);
      if (error?.invalidToken || code === 'UNREGISTERED') {
        await db.run(`UPDATE notification_deliveries SET status='invalid_token', next_attempt_at=NULL,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
        await db.batch(pushDeviceDeletionStatements(row.device_id, row.user_id, 'invalid_token'));
        result.invalidToken += 1;
      } else if (error?.retryable && attempt < maxAttempts) {
        const backoffSeconds = Math.min(3600, Math.max(Number(error.retryAfterSeconds || 0), 30 * (2 ** (attempt - 1))));
        await db.run(`UPDATE notification_deliveries SET status='pending_provider', next_attempt_at=?,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`,
          new Date(Date.now() + backoffSeconds * 1000).toISOString(), code, nowIso(), row.id, row.user_id);
      } else {
        const failed = await db.run(`UPDATE notification_deliveries SET status='failed', next_attempt_at=NULL,
          last_error=?, updated_at=? WHERE id=? AND status IN ('pending','pending_provider') AND user_id=?`, code, nowIso(), row.id, row.user_id);
        if (changesOf(failed)) {
          result.failed += 1;
          operationalLog('warn', 'fcm_delivery_failed', { code, count: attempt });
          // Alert once per failed transition; an operational alert's own
          // delivery failing must not alert about itself in a loop.
          if (row.notification_title !== OPERATIONAL_ALERT_TITLE) {
            await alertOperationalFailure(env, { entity: 'notification_delivery', entityId: row.id,
              action: 'fcm_failed_alert', code, dedupeMs: 0,
              body: 'في إشعار فشل إرساله بعد كل المحاولات. افتح حالة الخدمات في الإدارة لإعادة إرساله بصلاحية إدارة الإشعارات.' });
          }
        }
      }
    }
  }
  return result;
}


const newId = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const referralCode = () => `ING-${bytesToHex(crypto.getRandomValues(new Uint8Array(6))).toUpperCase()}`;
async function uniqueReferralCode(db) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = referralCode();
    if (!(await db.one('SELECT id FROM users WHERE referral_code=?', code))) return code;
  }
  throw new Error('referral_code_collision');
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
function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}
const cleanParams = (params) => params.map((value) => (value === undefined ? null : value));
// Keyset (cursor) pagination, Node parity: cursor = last row's sort key +
// id, so pages are stable/index-backed while new rows arrive (no OFFSET).
function encodeCursor(values) {
  return btoa(JSON.stringify(values)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeCursor(raw, arity) {
  if (!raw) return null;
  try {
    const text = atob(String(raw).replace(/-/g, '+').replace(/_/g, '/'));
    const values = JSON.parse(text);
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
function pageSlice(rows, limit, keyOf) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { page, pagination: { limit, hasMore,
    nextCursor: hasMore && page.length ? encodeCursor(keyOf(page[page.length - 1])) : null } };
}
// Admin dashboard contract (Node parity): home/overview summary-only,
// lists behind their own paginated sections, unscoped = legacy full.
const ADMIN_DASHBOARD_SECTIONS = ['home', 'overview', 'users', 'orders',
  'complaints', 'documents', 'captain-applications', 'purchases', 'coupons',
  'fee-tiers', 'fraud', 'trust', 'safety', 'providers', 'provider-events',
  'phone-challenges', 'notification-deliveries', 'audit', 'ledger'];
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
const ADMIN_STATS_CACHE_TTL_MS = 5000;
const CAPTAIN_ACCOUNT_SQL = `(role='captain' OR (multi_role_enabled=1
  AND granted_roles LIKE '%"captain"%'
  AND (CASE WHEN granted_role_expiries IS NULL THEN 1
    WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0
    WHEN json_type(granted_role_expiries,'$.captain') IS NULL THEN 1
    WHEN json_type(granted_role_expiries,'$.captain')<>'text' THEN 0
    WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.captain')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1
    ELSE 0 END)=1))`;
// Short summary cache keyed by D1 binding identity: isolates never share
// counts across databases, and a fresh binding simply misses safely.
const adminStatsCaches = new WeakMap();

class Db {
  constructor(binding) {
    if (!binding) throw httpError(500, 'قاعدة بيانات D1 غير مربوطة');
    this.binding = binding;
  }
  prepare(sql, params = []) {
    return this.binding.prepare(sql).bind(...cleanParams(params));
  }
  async one(sql, ...params) {
    return this.prepare(sql, params).first();
  }
  async all(sql, ...params) {
    const result = await this.prepare(sql, params).all();
    return result.results || [];
  }
  async run(sql, ...params) {
    return this.prepare(sql, params).run();
  }
  async batch(items) {
    return this.binding.batch(items.map(([sql, params = []]) => this.prepare(sql, params)));
  }
}
const changesOf = (result) => Number(result?.meta?.changes ?? result?.changes ?? 0);

async function ensureSeedDataOnce(db, env) {
  const tiers = DEFAULT_FEE_TIERS.map((tier) => [
    `tier_default_${tier.minFare}_${tier.maxFare ?? 'open'}`, tier.minFare, tier.maxFare, tier.fee,
  ]);
  const schemaStatements = [];
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS auth_identities (
    provider TEXT NOT NULL, subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(provider, subject), UNIQUE(provider, user_id)
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS safety_violations (
    id TEXT PRIMARY KEY, captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT REFERENCES orders(id),
    type TEXT NOT NULL, reason TEXT NOT NULL, suspended_until TEXT NOT NULL, created_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS provider_events (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
    event_type TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
    payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received',
    claim_token TEXT, claim_expires_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    received_at TEXT NOT NULL, processed_at TEXT, UNIQUE(provider,event_id))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS phone_verification_challenges (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    phone_e164 TEXT NOT NULL, phone_hash TEXT NOT NULL, code_hash TEXT,
    provider TEXT, provider_message_id TEXT, status TEXT NOT NULL DEFAULT 'pending_provider',
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS push_devices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    provider TEXT NOT NULL DEFAULT 'fcm', platform TEXT NOT NULL,
    token TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active',
    last_seen_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS notification_deliveries (
    id TEXT PRIMARY KEY, notification_id TEXT NOT NULL REFERENCES notifications(id),
    user_id TEXT NOT NULL REFERENCES users(id), device_id TEXT REFERENCES push_devices(id),
    channel TEXT NOT NULL DEFAULT 'fcm', status TEXT NOT NULL DEFAULT 'pending_provider',
    provider_message_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, last_error TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(notification_id,device_id,channel))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS trust_incidents (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reporter_id TEXT REFERENCES users(id),
    order_id TEXT REFERENCES orders(id), complaint_id TEXT UNIQUE REFERENCES complaints(id),
    type TEXT NOT NULL CHECK(type IN ('theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other')), severity TEXT NOT NULL DEFAULT 'minor' CHECK(severity IN ('minor','medium','serious')), status TEXT NOT NULL DEFAULT 'reported' CHECK(status IN ('reported','under_review','proven','rejected','resolved')),
    details TEXT NOT NULL, evidence_note TEXT, review_note TEXT, reviewed_by TEXT, reviewed_at TEXT,
    probation_until TEXT, restriction TEXT NOT NULL DEFAULT 'none' CHECK(restriction IN ('none','monitoring','limited_value','orders_paused')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS saved_addresses (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
    label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('home','work','other')), address TEXT NOT NULL,
    lat REAL CHECK(lat IS NULL OR (lat BETWEEN -90 AND 90)), lng REAL CHECK(lng IS NULL OR (lng BETWEEN -180 AND 180)), pin_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(pin_confirmed IN (0,1)), notes TEXT,
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CHECK((lat IS NULL AND lng IS NULL) OR (lat IS NOT NULL AND lng IS NOT NULL)),
    CHECK(pin_confirmed = 0 OR (lat IS NOT NULL AND lng IS NOT NULL))
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS consent_records (id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),document TEXT NOT NULL,version TEXT NOT NULL,source TEXT NOT NULL,accepted_at TEXT NOT NULL,UNIQUE(user_id,document,version))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS captain_documents (id TEXT PRIMARY KEY,captain_id TEXT NOT NULL REFERENCES users(id),document_type TEXT NOT NULL CHECK(document_type IN ('national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','profile_photo','national_id')),file_name TEXT,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,sha256 TEXT NOT NULL,data_url TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded','expired')),review_note TEXT,reviewed_by TEXT,reviewed_at TEXT,expires_at TEXT,superseded_at TEXT,image_width INTEGER,image_height INTEGER,image_destroyed_at TEXT,image_destroyed_reason TEXT,uploaded_by TEXT,submission_source TEXT NOT NULL DEFAULT 'captain' CHECK(submission_source IN ('captain','staff')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS saved_passengers (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
    relationship TEXT NOT NULL CHECK(relationship IN ('self','son','daughter','husband','wife','relative','other')), gender TEXT NOT NULL CHECK(gender IN ('male','female')), phone TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS coupons (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    audience TEXT NOT NULL CHECK(audience IN ('customer','captain','both')),
    reward_type TEXT NOT NULL CHECK(reward_type IN ('fee_exempt_orders','negotiation_points','fare_credit')),
    amount REAL NOT NULL CHECK(amount > 0), max_redemptions INTEGER, per_user_limit INTEGER NOT NULL DEFAULT 1,
    starts_at TEXT, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1,
    redemption_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
    reward_type TEXT NOT NULL, amount REAL NOT NULL, idempotency_key TEXT, created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS delivery_confirmation_codes (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
    customer_id TEXT NOT NULL REFERENCES users(id), captain_id TEXT REFERENCES users(id),
    code_hash TEXT NOT NULL, code_salt TEXT NOT NULL, hash_algo TEXT NOT NULL, code_ciphertext TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','consumed','locked','expired','superseded','frozen')),
    attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TEXT NOT NULL, consumed_at TEXT, locked_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS rate_limit_counters (
    bucket TEXT NOT NULL, key_hash TEXT NOT NULL,
    window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
    reset_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY(bucket, key_hash, window_start))`, []]);

  schemaStatements.push([`CREATE TABLE IF NOT EXISTS capability_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, capability TEXT NOT NULL, effect TEXT NOT NULL DEFAULT 'grant' CHECK(effect IN ('grant','deny')), granted_by TEXT, reason TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(subject_type,subject_id,capability))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS support_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, order_id TEXT, subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open', assigned_to TEXT, assigned_at TEXT, sla_due_at TEXT, first_response_at TEXT, last_message_at TEXT, user_unread INTEGER NOT NULL DEFAULT 0, staff_unread INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_role TEXT NOT NULL, body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS support_thread_events (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, actor_id TEXT, actor_role TEXT, event_type TEXT NOT NULL CHECK(event_type IN ('created','assigned','claimed','transferred','first_response','staff_reply','customer_reply','internal_note','status_changed','resolved','closed','reopened')), from_status TEXT, to_status TEXT, assignee_id TEXT, cycle_no INTEGER NOT NULL DEFAULT 1, metadata TEXT, created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS team_task_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'support' CHECK(category IN ('support','orders','verification','accounting','development','other')), thread_id TEXT, order_id TEXT, status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','paused','closed')), started_at TEXT NOT NULL, last_resumed_at TEXT, paused_at TEXT, closed_at TEXT, closed_by TEXT, accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK(accumulated_seconds>=0), note TEXT, idempotency_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  // C-20 anti-abuse identity hashes (see Node initDb).
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS deleted_identity_hashes (identity_hash TEXT PRIMARY KEY, reason TEXT NOT NULL, restricted_until TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS fee_exemptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, orders_total INTEGER NOT NULL DEFAULT 0, orders_remaining INTEGER NOT NULL DEFAULT 0, starts_at TEXT, expires_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL, created_by TEXT, revoked_by TEXT, revoked_at TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS fee_exemption_uses (
    id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('grant','counter')),
    exemption_id TEXT REFERENCES fee_exemptions(id), order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
    user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL,
    standard_fee REAL NOT NULL, charged_fee REAL NOT NULL, debited_at TEXT, created_at TEXT NOT NULL,
    CHECK((source='grant' AND exemption_id IS NOT NULL) OR (source='counter' AND exemption_id IS NULL)))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL)`, []]);
  // Activity-rank history (migration 0043, Node parity): level changes
  // after completed orders only; tracking starts at deployment, no backfill.
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS rank_history (id TEXT PRIMARY KEY,captain_id TEXT NOT NULL REFERENCES users(id),order_id TEXT UNIQUE REFERENCES orders(id),level TEXT NOT NULL,level_index INTEGER NOT NULL CHECK(level_index >= 0),weighted_orders REAL NOT NULL DEFAULT 0,created_at TEXT NOT NULL)`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS account_risk_signals (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, related_user_id TEXT NOT NULL,
    signal_type TEXT NOT NULL, signal_hash TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'high' CHECK(severity IN ('low','medium','high')),
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','dismissed','confirmed')),
    details TEXT, created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT, review_note TEXT,
    UNIQUE(user_id, related_user_id, signal_type, signal_hash))`, []]);
  schemaStatements.push([`CREATE TABLE IF NOT EXISTS negotiation_point_uses (
    id TEXT PRIMARY KEY, offer_id TEXT NOT NULL UNIQUE REFERENCES offers(id),
    captain_id TEXT NOT NULL REFERENCES users(id), order_id TEXT NOT NULL REFERENCES orders(id),
    date_key TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('free','paid')),
    idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)`, []]);
  try { await db.batch(schemaStatements); } catch (error) {
    // D1 batch is atomic: one incompatible statement must not prevent the
    // rest of runtime schema ensure (0019 tables) from being created.
    operationalLog('error', 'schema_ensure_batch_failed', { code: error?.code || 'schema_ensure_batch_failed' });
    for (const [sql, params] of schemaStatements) {
      try { await db.run(sql, ...params); } catch (e) { operationalLog('error', 'schema_ensure_statement_failed', { code: e?.code || 'schema_ensure_statement_failed' }); }
    }
  }
  const columnDefinitions = [
    ['users', 'gender', "TEXT CHECK(gender IS NULL OR gender IN ('male','female'))"], ['users', 'order_suspended_until', 'TEXT'],
    ['users', 'suspension_reason', 'TEXT'], ['users','trust_order_suspended_until','TEXT'], ['users','trust_order_suspension_reason','TEXT'], ['users','phone_verified_at','TEXT'],
    ['users','phone_verification_status',"TEXT NOT NULL DEFAULT 'unverified'"],
    ['point_purchases','provider','TEXT'], ['point_purchases','provider_checkout_id','TEXT'],
    ['point_purchases','provider_status','TEXT'], ['point_purchases','currency',"TEXT NOT NULL DEFAULT 'EGP'"],
    ['point_purchases','idempotency_key','TEXT'], ['point_purchases','checkout_url','TEXT'],
    ['point_purchases','expires_at','TEXT'], ['point_purchases','confirmed_at','TEXT'],
    ['point_purchases','transfer_reference','TEXT'], ['point_purchases','status_reason','TEXT'],
    ['point_purchases','refunded_at','TEXT'], ['point_purchases','disputed_at','TEXT'], ['point_purchases','fulfillment_token','TEXT'],
    ['point_purchases','clawed_points',"INTEGER NOT NULL DEFAULT 0"], ['point_purchases','held_points',"INTEGER NOT NULL DEFAULT 0"],
    ['orders', 'ride_vehicle_type', "TEXT CHECK(ride_vehicle_type IS NULL OR ride_vehicle_type IN ('taxi','private_car','microbus','motorcycle'))"],
    ['orders', 'preferred_captain_gender', "TEXT NOT NULL DEFAULT 'any' CHECK(preferred_captain_gender IN ('any','male','female'))"], ['orders','passenger_gender',"TEXT CHECK(passenger_gender IS NULL OR passenger_gender IN ('male','female'))"], ['orders','passenger_relationship',"TEXT CHECK(passenger_relationship IS NULL OR passenger_relationship IN ('self','son','daughter','husband','wife','relative','other'))"], ['orders','passenger_name','TEXT'], ['orders','passenger_phone','TEXT'], ['orders','recipient_name','TEXT'], ['orders','recipient_phone','TEXT'], ['orders','pre_dispute_status','TEXT'], ['orders','pickup_pin_confirmed',"INTEGER NOT NULL DEFAULT 0 CHECK(pickup_pin_confirmed IN (0,1))"], ['orders','dropoff_pin_confirmed',"INTEGER NOT NULL DEFAULT 0 CHECK(dropoff_pin_confirmed IN (0,1))"], ['orders','pickup_accuracy','REAL CHECK(pickup_accuracy IS NULL OR (pickup_accuracy>0 AND pickup_accuracy<=100000))'], ['orders','dropoff_accuracy','REAL CHECK(dropoff_accuracy IS NULL OR (dropoff_accuracy>0 AND dropoff_accuracy<=100000))'],
    ['users','verification_document_reference','TEXT'], ['users','verification_note','TEXT'],
    ['users','verification_reviewed_at','TEXT'], ['users','verification_reviewed_by','TEXT'],
    ['notifications','read_at','TEXT'], ['notifications','category',"TEXT NOT NULL DEFAULT 'account'"], ['users','notification_preferences','TEXT'], ['complaints','resolution_note','TEXT'],
    ['complaints','resolution_outcome','TEXT'], ['complaints','resolved_by','TEXT'], ['complaints','resolved_at','TEXT'], ['complaints','sla_due_at','TEXT'], ['complaints','first_response_at','TEXT'], ['complaints','assigned_to','TEXT'], ['complaints','assigned_at','TEXT'], ['users','deleted_at','TEXT'], ['users','trust_probation_until','TEXT'], ['users','trust_restriction',"TEXT NOT NULL DEFAULT 'none'"], ['users','trust_restriction_reason','TEXT'], ['users','multi_role_enabled',"INTEGER NOT NULL DEFAULT 0"], ['users','granted_roles','TEXT'], ['users','granted_role_expiries','TEXT'], ['users','active_role','TEXT'], ['users','fare_credit_balance',"REAL NOT NULL DEFAULT 0"], ['orders','fare_credit_applied',"REAL NOT NULL DEFAULT 0"], ['orders','idempotency_key','TEXT'], ['orders','creation_fingerprint','TEXT'], ['orders','assignment_token','TEXT'], ['orders','cancellation_token','TEXT'], ['orders','completion_token','TEXT'], ['orders','cancellation_reason','TEXT'], ['orders','cancellation_category','TEXT'], ['orders','cancelled_at','TEXT'], ['coupon_redemptions','idempotency_key','TEXT'],
    ['capability_grants','effect',"TEXT NOT NULL DEFAULT 'grant' CHECK(effect IN ('grant','deny'))"],
    ['captain_documents','expires_at','TEXT'], ['captain_documents','superseded_at','TEXT'],
    ['captain_documents','image_width','INTEGER'], ['captain_documents','image_height','INTEGER'],
    ['captain_documents','image_destroyed_at','TEXT'], ['captain_documents','image_destroyed_reason','TEXT'],
    ['captain_documents','uploaded_by','TEXT'], ['captain_documents','submission_source',"TEXT NOT NULL DEFAULT 'captain' CHECK(submission_source IN ('captain','staff'))"],
    ['sessions','active_role','TEXT'], ['sessions','last_seen_at','TEXT'], ['sessions','refresh_hash','TEXT'], ['sessions','prev_refresh_hash','TEXT'], ['sessions','refresh_expires_at','TEXT'], ['sessions','device_label','TEXT'], ['sessions','revoked_at','TEXT'], ['sessions','session_id','TEXT'], ['users','ban_until','TEXT'], ['users','ban_reason','TEXT'], ['users','closed_at','TEXT'], ['users','force_profile_completion',"INTEGER NOT NULL DEFAULT 0"], ['users','profile_photo_visibility',"TEXT NOT NULL DEFAULT 'hidden' CHECK(profile_photo_visibility IN ('public','hidden'))"], ['users','avatar3d_id','TEXT'],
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
    ['orders','customer_fee','REAL'], ['orders','customer_fee_base','REAL'],
    ['orders','customer_fee_free_applied',"INTEGER NOT NULL DEFAULT 0"],
    ['orders','captain_daily_free_applied',"INTEGER NOT NULL DEFAULT 0"],
    ['orders','debt_applied_at','TEXT'],
    ['users','captain_debt_balance',"REAL NOT NULL DEFAULT 0"],
    ['users','captain_debt_updated_at','TEXT'],
    ['orders','passenger_count','INTEGER'],
    ['orders','vehicle_preference','TEXT'],
    ['orders','stops','TEXT'],
  ];
  // D1 rejects compound SELECTs over pragma_table_info ("too many terms
  // in compound SELECT"), which once made ensureSeedData throw before
  // ALTERs and turned every API route into a 500. One table-valued
  // pragma JOIN (the same shape readiness already uses) reads every
  // column in a single D1 round trip instead of thirteen; never UNION.
  const ensuredTables = new Set(['users','orders','point_purchases','notifications','complaints','coupon_redemptions','captain_documents','sessions','provider_events','referral_rewards','support_threads','offers','capability_grants']);
  const existingColumns = new Set();
  for (const row of schemaRowsFromMaster(await db.all(SCHEMA_MASTER_SQL)).tableColumns) {
    if (ensuredTables.has(row.tbl)) existingColumns.add(`${row.tbl}.${row.col}`);
  }
  const alterStatements = columnDefinitions
    .filter(([table, column]) => !existingColumns.has(`${table}.${column}`))
    .map(([table, column, definition]) => [`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`, []]);
  if (alterStatements.length) {
    try { await db.batch(alterStatements); }
    catch (batchError) {
      // Atomic batch rolled back; apply individually so one bad/duplicate
      // column cannot block the remaining 0017/0019 columns.
      for (const [sql, params] of alterStatements) {
        try { await db.run(sql, ...params); }
        catch (error) {
          if (!/duplicate column/i.test(String(error?.message || error))) throw error;
        }
      }
    }
  }
  // One batch for the cold-init backfills: four separate D1 round trips
  // here were paid by the first Google exchange on a fresh isolate.
  await db.batch([
    [`UPDATE sessions SET last_seen_at=COALESCE(last_seen_at,created_at),
        refresh_expires_at=COALESCE(refresh_expires_at,?) WHERE refresh_expires_at IS NULL OR last_seen_at IS NULL`,
      [new Date(Date.now() + REFRESH_ABSOLUTE_MS).toISOString()]],
    // Stable device-session id (Node parity): token_hash rotates,
    // session_id does not, so list/delete ids survive rotation.
    [`UPDATE sessions SET session_id=substr(token_hash,1,32)
        WHERE session_id IS NULL OR session_id=''`, []],
    [`UPDATE referral_rewards SET granted_at=COALESCE(granted_at, created_at),
        updated_at=COALESCE(updated_at, created_at) WHERE status='granted'`, []],
    ['UPDATE referral_rewards SET updated_at=COALESCE(updated_at, created_at)', []],
  ]);

  const indexStatements = [
    ['CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_session_id ON sessions(session_id) WHERE session_id IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,last_seen_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_hash) WHERE refresh_hash IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_capability_subject ON capability_grants(subject_type,subject_id,revoked_at,expires_at)', []],
    ["CREATE UNIQUE INDEX IF NOT EXISTS idx_support_one_open_appeal ON support_threads(user_id) WHERE category='appeal' AND status IN ('open','pending','assigned','waiting_customer','waiting_staff')", []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_user ON support_threads(user_id,updated_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_status ON support_threads(status,assigned_to,updated_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread ON support_messages(thread_id,created_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fee_exemptions_user ON fee_exemptions(user_id,status,expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_exemption ON fee_exemption_uses(exemption_id,created_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fee_exemption_uses_user ON fee_exemption_uses(user_id,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_negotiation_point_uses_captain_date ON negotiation_point_uses(captain_id,date_key,created_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_rewards_grant_token ON referral_rewards(grant_token) WHERE grant_token IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_referral_rewards_status_referrer ON referral_rewards(status,referrer_id,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_account_risk_signals_status_created ON account_risk_signals(status,created_at DESC,id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_account_risk_signals_pair ON account_risk_signals(user_id,related_user_id,status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_created_id ON orders(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_users_created_id ON users(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_completed_captain_customer ON orders(status, captain_id, customer_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_completed_customer_captain ON orders(status, customer_id, captain_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_complaints_against_status ON complaints(against_id, status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_audit_actor_entity_action ON audit_log(actor_id, entity, action)', []],
    ['CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_saved_passengers_owner ON saved_passengers(owner_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_offers_order_created ON offers(order_id, created_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_offers_captain_created ON offers(captain_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_point_purchases_captain ON point_purchases(captain_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON ledger(user_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ledger_order ON ledger(order_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings(ratee_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_rank_history_captain_created ON rank_history(captain_id, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_rank_history_captain_level ON rank_history(captain_id, level_index DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_complaints_status_created ON complaints(status, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_offers_captain_order ON offers(captain_id, order_id)', []],
    ["CREATE UNIQUE INDEX IF NOT EXISTS idx_offers_one_pending ON offers(order_id, captain_id) WHERE status='pending'", []],
    ['CREATE INDEX IF NOT EXISTS idx_offers_pending_expiry ON offers(status, expires_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_page ON support_threads(status, updated_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread_page ON support_messages(thread_id, created_at, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_customer_created_id ON orders(customer_id, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_captain_created_id ON orders(captain_id, created_at DESC, id DESC)', []],
    ["CREATE INDEX IF NOT EXISTS idx_orders_captain_earnings ON orders(captain_id, final_fare, platform_fee) WHERE status='completed'", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_priority_page ON support_threads((CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_user_priority_page ON support_threads(user_id, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ["CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_priority_page ON support_threads(assigned_to, (CASE status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END), updated_at DESC, id DESC)", []],
    ['CREATE INDEX IF NOT EXISTS idx_support_messages_thread_visible_page ON support_messages(thread_id, is_internal, created_at, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_threads_snapshot_page ON support_threads(updated_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_events_thread_created ON support_thread_events(thread_id, created_at, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_events_type_created ON support_thread_events(event_type, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_support_events_actor_created ON support_thread_events(actor_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_team_tasks_user_status ON team_task_sessions(user_id, status, updated_at DESC)', []],
    ["CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_one_running ON team_task_sessions(user_id) WHERE status='running'", []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_team_tasks_idempotency ON team_task_sessions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_admin_complaints_page   ON complaints((CASE WHEN status IN (\'open\',\'reviewing\') THEN 0 ELSE 1 END),     COALESCE(sla_due_at, created_at), id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_captain_documents_created_id   ON captain_documents(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_point_purchases_created_id   ON point_purchases(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_point_purchases_status_created   ON point_purchases(status, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_coupons_created_id   ON coupons(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fee_tiers_active_min   ON fee_tiers(active, min_fare, id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fraud_flags_created_id   ON fraud_flags(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created   ON fraud_flags(status, created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_priority_page   ON trust_incidents((CASE WHEN status IN (\'reported\',\'under_review\') THEN 0 ELSE 1 END),     created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_safety_violations_created_id   ON safety_violations(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_provider_events_received_id   ON provider_events(received_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_phone_challenges_created_id   ON phone_verification_challenges(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notification_deliveries_created_id   ON notification_deliveries(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_audit_created_id   ON audit_log(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ledger_created_id   ON ledger(created_at DESC, id DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ledger_type_amount   ON ledger(type, amount)', []],
    ['CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_reset ON rate_limit_counters(reset_at)', []],
    ['CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_log(entity, entity_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_captain_created ON orders(captain_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notifications_user_category_created ON notifications(user_id, category, created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user_created ON notification_deliveries(user_id, created_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_idempotency ON point_purchases(idempotency_key) WHERE idempotency_key IS NOT NULL', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_transfer_reference ON point_purchases(transfer_reference) WHERE transfer_reference IS NOT NULL', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_point_purchases_provider_checkout ON point_purchases(provider, provider_checkout_id) WHERE provider IS NOT NULL AND provider_checkout_id IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_provider_events_entity ON provider_events(entity_type,entity_id,received_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_phone_challenges_user ON phone_verification_challenges(user_id,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id,status)', []],
    ['CREATE INDEX IF NOT EXISTS idx_notification_deliveries_status ON notification_deliveries(status,next_attempt_at)', []],['CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records(user_id,document,accepted_at DESC)',[]],['CREATE INDEX IF NOT EXISTS idx_captain_documents_captain ON captain_documents(captain_id,status,created_at DESC)',[]],['CREATE INDEX IF NOT EXISTS idx_complaints_sla ON complaints(status,sla_due_at)',[]], ["CREATE UNIQUE INDEX IF NOT EXISTS idx_complaints_one_open_dispute ON complaints(order_id) WHERE category='dispute' AND status IN ('open','reviewing')",[]],
    ['CREATE INDEX IF NOT EXISTS idx_saved_addresses_owner ON saved_addresses(owner_id,is_default DESC,updated_at DESC)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_addresses_one_default ON saved_addresses(owner_id) WHERE is_default=1', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_user_status ON trust_incidents(user_id,status,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_status_created ON trust_incidents(status,created_at DESC)', []],
    ['CREATE INDEX IF NOT EXISTS idx_trust_incidents_order ON trust_incidents(order_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_ratings_ratee_rater ON ratings(ratee_id,rater_id)', []],
    ['CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON orders(cancelled_by,status)', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_customer_idempotency ON orders(customer_id,idempotency_key) WHERE idempotency_key IS NOT NULL', []],
    ['CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_completion_token ON orders(completion_token) WHERE completion_token IS NOT NULL', []],
    ['CREATE INDEX IF NOT EXISTS idx_users_multi_role ON users(multi_role_enabled, active_role)', []], ['CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_idempotency ON coupon_redemptions(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL', []], ['CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, created_at DESC)', []], ['CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_user ON coupon_redemptions(coupon_id, user_id)', []], ['CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_codes_one_active ON delivery_confirmation_codes(order_id) WHERE status=\'active\'', []], ['CREATE INDEX IF NOT EXISTS idx_delivery_codes_order_created ON delivery_confirmation_codes(order_id, created_at DESC)', []],
  ];

  // Repair indexes created with older shorter definitions: CREATE IF NOT
  // EXISTS is a no-op on a same-named stale index, which failed readiness
  // in production (idx_sessions_user, idx_fee_tiers_active_min,
  // idx_fraud_flags_status_created). Drop any contract index whose stored
  // definition differs; the batch below recreates it correctly.
  try {
    const existingIndexes = new Map(schemaRowsFromMaster(await db.all(SCHEMA_MASTER_SQL)).indexRows
      .map((row) => [row.name, normalizeIndexSql(row.sql)]));
    const stale = Object.entries(READINESS_INDEX_DEFS)
      .filter(([name, signature]) => existingIndexes.has(name) && existingIndexes.get(name) !== signature)
      .map(([name]) => name);
    for (const name of stale) await db.run(`DROP INDEX IF EXISTS ${name}`);
  } catch { /* readiness surfaces any unrepaired index */ }
  try { await db.batch(indexStatements); }
  catch (batchError) {
    for (const [sql, params] of indexStatements) {
      try { await db.run(sql, ...params); }
      catch (error) {
        // A duplicate-data unique index must be visible in logs but must not
        // take health/config/auth down for every user.
        operationalLog('error', 'schema_index_failed', { code: error?.code || 'schema_index_failed' });
      }
    }
  }
  await db.batch(tiers.map(([id, min, max, fee]) => [
    `INSERT OR IGNORE INTO fee_tiers(id,min_fare,max_fare,fee,active,created_by,created_at)
     VALUES(?,?,?,?,1,'system',?)`,
    [id, min, max, fee, nowIso()],
  ]));

  const admin = await db.one("SELECT id FROM users WHERE role='admin' LIMIT 1");
  if (!admin && env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = String(env.ADMIN_EMAIL).trim().toLowerCase();
    if (String(env.ADMIN_PASSWORD).length < 12) {
      operationalLog('warn', 'admin_bootstrap_skipped', { code: 'weak_password' });
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      operationalLog('warn', 'admin_bootstrap_skipped', { code: 'invalid_email' });
    } else {
      const existing = await db.one('SELECT id, role FROM users WHERE email=? OR phone=?', email, `admin:${email}`);
      if (existing) {
        operationalLog('warn', 'admin_bootstrap_skipped', { code: 'email_in_use' });
      } else {
        const adminId = newId('usr');
        const result = await db.run(
          `INSERT OR IGNORE INTO users
           (id,role,name,phone,email,password_hash,status,verification_status,referral_code,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?)`,
          adminId, 'admin', 'إدارة انجوبيا', `admin:${email}`, email,
          await hashPassword(env.ADMIN_PASSWORD), 'active', 'verified', await uniqueReferralCode(db), nowIso(),
        );
        if (changesOf(result) > 0) {
          await db.run('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
            newId('aud'), adminId, 'user', adminId, 'admin_bootstrapped',
            JSON.stringify(sanitizeMetadata({ method: 'configured_secret' })), nowIso());
        }
      }
    }
  }

}

// Schema/seed checks are isolate-level initialization, not per-request work.
// Repeating ~100 D1 statements on every API call made Google exchange take
// tens of seconds on a slow D1 link. Memoize per D1 binding; a failed init
// is evicted so the next request can recover.
const seedDataPromises = new WeakMap();
function ensureSeedData(db, env) {
  const binding = db.binding || db;
  let byConfig = seedDataPromises.get(binding);
  if (!byConfig) { byConfig = new Map(); seedDataPromises.set(binding, byConfig); }
  const key = `${env.ADMIN_EMAIL || ''}|${env.ADMIN_PASSWORD ? 'configured' : ''}`;
  if (!byConfig.has(key)) {
    const promise = ensureSeedDataOnce(db, env).catch((error) => { byConfig.delete(key); throw error; });
    byConfig.set(key, promise);
  }
  return byConfig.get(key);
}

function corsHeaders(request, env = {}) {
  const origin = allowedCorsOrigin(request.headers.get('Origin'), { ...requestEnvs.get(request), ...env });
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()',
    'Content-Security-Policy': API_CSP,
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Request-Id': requestIds.get(request) || 'unknown',
    'Cache-Control': 'no-store',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Request-Id, Idempotency-Key, X-Ingobia-Client';
    headers['Access-Control-Expose-Headers'] = 'X-Request-Id, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset';
    headers['Access-Control-Allow-Methods'] = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
    headers.Vary = 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
  }
  return headers;
}
function json(request, status, payload, extraHeaders = {}, env = {}) {
  // Cache-Control is forced last: no caller may make an API (personal)
  // response cacheable by passing its own header.
  const { 'Set-Cookie': setCookies, ...rest } = extraHeaders;
  const headers = new Headers({ ...corsHeaders(request, env), ...rest, 'Cache-Control': 'no-store' });
  // Each cookie is appended separately: an array value in a plain headers
  // object is comma-joined into ONE Set-Cookie header, which browsers and
  // the same-origin Pages proxy can misparse (session + refresh must both
  // survive the round-trip as distinct cookies).
  for (const cookie of [].concat(setCookies || [])) headers.append('Set-Cookie', cookie);
  return new Response(JSON.stringify(payload), { status, headers });
}
async function readRawBody(request, maxBytes = 65_536) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > maxBytes) throw httpError(413, 'حجم الطلب كبير جدًا', 'body_too_large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw httpError(413, 'حجم الطلب كبير جدًا', 'body_too_large');
  return text;
}
function parseJsonBody(text) {
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not-object');
    return parsed;
  } catch { throw httpError(400, 'البيانات المرسلة غير صحيحة'); }
}
function bearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}
function cookieValue(request, name) {
  const cookies = String(request.headers.get('Cookie') || '').split(';').map((c) => c.trim());
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  if (!found) return null;
  // C-20: a malformed %-escape in a cookie must read as "no credential"
  // (401), never throw URIError into a 500.
  try { return decodeURIComponent(found.slice(name.length + 1)); } catch { return null; }
}
function sessionCookieValue(request) {
  return cookieValue(request, SESSION_COOKIE) || cookieValue(request, LEGACY_SESSION_COOKIE);
}
function sessionToken(request) { return bearerToken(request) || sessionCookieValue(request); }
function sessionCookie(request, token) {
  const secure = new URL(request.url).protocol === 'https:';
  const name = secure ? SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${ACCESS_TOKEN_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
function refreshCookieValue(request) { return cookieValue(request, REFRESH_COOKIE) || cookieValue(request, LEGACY_REFRESH_COOKIE); }
function refreshCookie(request, token) {
  const secure = new URL(request.url).protocol === 'https:';
  const name = secure ? REFRESH_COOKIE : LEGACY_REFRESH_COOKIE;
  return `${name}=${token}; HttpOnly; Path=/; Max-Age=${REFRESH_ABSOLUTE_MS / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
// Browser JSON never carries the refresh credential.
function authPayload(request, user, token, refreshToken, points) {
  // 15-minute access token may transit auth JSON; web client keeps it in
  // memory only, never persists it. Refresh never reaches browser JSON.
  return { user, token, ...(nativeTokenClient(request) ? { refreshToken } : {}), points };
}
function clearSessionCookies(request) {
  const secure = new URL(request.url).protocol === 'https:';
  return [
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    `${LEGACY_REFRESH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`,
  ];
}
// Scheduled expiry purge for rate-limit counters: bounded batches that
// keep draining (high safety cap; the next cron minute continues), active
// counters are never cleared. Runs from scheduled(), never per request.
export async function cleanupExpiredRateLimitCounters(db, now = Date.now()) {
  let deleted = 0;
  for (let batch = 0; batch < 100; batch += 1) {
    const result = await db.run(`WITH expired AS (
        SELECT bucket, key_hash, window_start FROM rate_limit_counters
        WHERE reset_at <= ? ORDER BY reset_at LIMIT 100)
      DELETE FROM rate_limit_counters
      WHERE (bucket, key_hash, window_start) IN (SELECT bucket, key_hash, window_start FROM expired)`, now);
    const changes = changesOf(result);
    deleted += changes;
    if (changes < 100) break;
  }
  return deleted;
}
// Scheduled purge of fully-expired sessions (dead credentials whose
// device never returned). Bounded batches; live sessions never touched.
export async function cleanupExpiredSessions(db, now = nowIso()) {
  let deleted = 0;
  for (let batch = 0; batch < 100; batch += 1) {
    const result = await db.run(`DELETE FROM sessions WHERE token_hash IN (
           SELECT token_hash FROM sessions
           WHERE COALESCE(refresh_expires_at, expires_at) <= ?
           ORDER BY COALESCE(refresh_expires_at, expires_at) LIMIT 500)`, now);
    const changes = changesOf(result);
    deleted += changes;
    if (changes < 500) break;
  }
  return deleted;
}
export async function processExpiredSessionCleanup(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  return cleanupExpiredSessions(db);
}
export async function processPrivacyRetentionCleanup(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  const ctx = new ApiContext(new Request('https://internal.invalid/'), env);
  return ctx.cleanupPrivacyRetention();
}
export async function processRateLimitCleanup(env = {}) {
  const db = new Db(env.DB);
  await ensureSeedData(db, env);
  return cleanupExpiredRateLimitCounters(db);
}
// Network dimension for rate limiting. Normally Cloudflare's own
// connecting-IP header; X-Forwarded-For is client-spoofable and is never
// used. The one exception is the same-origin Pages proxy
// (functions/api/[[path]].js) when it hops over the public workers.dev URL:
// then CF-Connecting-IP would be shared proxy egress for every user, so the
// proxy forwards the real client IP — accepted ONLY with the
// API_PROXY_SECRET shared secret, so a direct caller cannot spoof it to
// rotate rate-limit buckets. With the service binding the original
// CF-Connecting-IP arrives unchanged and no secret is involved.
export function rateLimitClientIp(request, env = {}) {
  const secret = String(env.API_PROXY_SECRET || '');
  const presented = String(request.headers.get('x-ingobia-proxy-secret') || '');
  const forwarded = String(request.headers.get('x-ingobia-client-ip') || '').trim();
  if (secret && presented.length === secret.length
    && /^[0-9a-fA-F:.]{3,45}$/.test(forwarded)) {
    let diff = 0;
    for (let i = 0; i < secret.length; i += 1) diff |= secret.charCodeAt(i) ^ presented.charCodeAt(i);
    if (diff === 0) return forwarded.replace(/^::ffff:/, '');
  }
  return String(request.headers.get('CF-Connecting-IP') || 'unknown').replace(/^::ffff:/, '');
}
// C-18: weighted sliding window over durable D1 counters (limits survive
// isolate churn and are shared across isolates; Cloudflare WAF remains a
// second layer). The previous window still counts in proportion to its
// overlap with the last windowMs, so a burst straddling a fixed-window
// boundary cannot spend twice the limit. Dimensions: subject (survives IP
// rotation), subject+network, and a pure network dimension at 10x the
// subject limit (one network hammering many subjects is capped without
// punishing shared NATs); anonymous buckets are network-only. Keys are
// hashed; no raw IP or subject is stored. options.peek checks without
// charging (webhook: only failed signatures are charged).
async function rateLimit(ctx, request, bucket, subject = '', options = {}) {
  const config = RATE_LIMITS[bucket] || { limit: 100, windowMs: 15 * 60 * 1000 };
  const ip = rateLimitClientIp(request, ctx.env);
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
  // No expiry DELETE on the request path: processRateLimitCleanup runs on
  // the minute cron, so a rate-limited request pays only for its own
  // counter increments (plus one previous-window read per dimension).
  let highestRatio = 0;
  for (const dimension of dimensions) {
    const keyHash = await sha256Hex(`${bucket}:${dimension.key}`);
    let count;
    if (peek) {
      count = Number((await ctx.db.one(`SELECT count FROM rate_limit_counters
        WHERE bucket=? AND key_hash=? AND window_start=?`,
        bucket, keyHash, windowStart))?.count || 0);
    } else {
      count = Number((await ctx.db.one(`INSERT INTO rate_limit_counters(bucket,key_hash,window_start,count,reset_at,updated_at)
        VALUES(?,?,?,1,?,?)
        ON CONFLICT(bucket,key_hash,window_start)
        DO UPDATE SET count=count+1, updated_at=excluded.updated_at
        RETURNING count`,
        bucket, keyHash, windowStart, resetAt, now))?.count || 0);
    }
    const prev = Number((await ctx.db.one(`SELECT count FROM rate_limit_counters
      WHERE bucket=? AND key_hash=? AND window_start=?`,
      bucket, keyHash, windowStart - config.windowMs))?.count || 0);
    const effective = count + prev * prevWeight + (peek ? 1 : 0);
    highestRatio = Math.max(highestRatio, effective / dimension.limit);
  }
  const info = {
    limit: config.limit,
    remaining: Math.max(0, Math.floor(config.limit * (1 - highestRatio))),
    reset: Math.ceil(resetAt / 1000),
  };
  if (highestRatio > 1) {
    const error = httpError(429, 'محاولات كثيرة، حاول لاحقًا');
    error.code = 'rate_limited';
    error.retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
    error.rateLimit = info;
    throw error;
  }
  return info;
}

let nominatimCacheCleanupAt = 0;
class ApiContext {
  constructor(request, env) {
    this.request = request;
    this.env = env || {};
    this.db = new Db(this.env.DB);
    this.user = null;
    this._feeTiers = null;
    this.providers = providerStatus(this.env);
  }
  auditStatement(actorId, entity, entityId, action, metadata = {}, guard = null) {
    if (!guard) return ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), actorId, entity, entityId, action, JSON.stringify(sanitizeMetadata(metadata)), nowIso()]];
    return [`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE ${guard.sql}`,
      [newId('aud'), actorId, entity, entityId, action, JSON.stringify(sanitizeMetadata(metadata)), nowIso(), ...(guard.params || [])]];
  }
  // Notification governance (Node parity): in-app row always lands;
  // critical order/account push always sends; routine same-order and
  // support updates coalesce for one minute and routine order push is
  // capped per recipient/order; rewards/marketing (opt-in) respect quiet
  // hours, batching and the daily cap. Counts are distinct notifications,
  // never delivery rows. No nearby-order push exists or is created here.
  async notificationDecision(userId, category, stamp, title = null, orderId = null) {
    const recipient = await this.db.one(
      'SELECT notification_preferences FROM users WHERE id=?', userId);
    const now = new Date(stamp);
    const pushStats = async (condition, ...params) => await this.db.one(
      `SELECT MAX(d.created_at) recent_at, COUNT(DISTINCT d.notification_id) c
       FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
       WHERE d.user_id=? AND d.status IN ('pending','pending_provider','sent','skipped_provider_not_configured')
         AND ${condition}`, userId, ...params) || {};
    const orderStats = category === 'orders' && orderId
      ? await pushStats('n.order_id=?', orderId) : {};
    const supportStats = category === 'support'
      ? await pushStats("n.category='support'") : {};
    const nonEssential = ['rewards', 'marketing'].includes(category);
    const nonEssentialStats = nonEssential
      ? await pushStats("n.category IN ('rewards','marketing') AND d.created_at>=?",
        cairoDayStartUtc(now)) : {};
    const nonEssentialRecent = nonEssential
      ? await pushStats("n.category IN ('rewards','marketing')") : {};
    return notificationPushDecision({
      category, title, preferences: recipient?.notification_preferences, now,
      recentOrderPushAt: orderStats.recent_at || null,
      orderPushCount: orderStats.c || 0,
      recentSupportPushAt: supportStats.recent_at || null,
      recentNonEssentialAt: nonEssentialRecent.recent_at || null,
      todayNonEssentialCount: nonEssentialStats.c || 0,
    });
  }
  notificationDeliveryPlan(decision) {
    if (decision.action === 'batch') return { status: 'batched', nextAttemptAt: null, lastError: decision.reason };
    if (decision.action === 'suppress') return { status: 'suppressed', nextAttemptAt: null, lastError: decision.reason };
    if (!this.providers.push.configured) {
      return { status: 'skipped_provider_not_configured', nextAttemptAt: null, lastError: null };
    }
    return { status: 'pending_provider',
      nextAttemptAt: decision.action === 'defer' ? decision.deferUntil : null,
      lastError: decision.action === 'defer' ? 'quiet_hours' : null };
  }
  // The decision read above can race another offer/stage write. For a
  // routine order push, re-check cap/coalescing inside the delivery INSERT
  // itself (same D1 batch/statement), so concurrent writers cannot both
  // queue a device push inside the same minute or past the per-order cap.
  notificationDeliveryExpressions(userId, title, orderId, category, plan, stamp, notificationId) {
    const eligible = category === 'orders' && orderId
      && !NOTIFICATION_CRITICAL_ORDER_TITLES.includes(String(title || ''))
      && ['pending_provider', 'skipped_provider_not_configured'].includes(plan.status);
    if (!eligible) {
      return { statusSql: '?', statusParams: [plan.status],
        errorSql: '?', errorParams: [plan.lastError] };
    }
    const threshold = new Date(Date.parse(stamp)
      - NOTIFICATION_ORDER_COALESCE_SECONDS * 1000).toISOString();
    const countSql = `(SELECT COUNT(DISTINCT d.notification_id)
      FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
      WHERE d.user_id=? AND n.order_id=? AND n.id<>?
        AND d.status IN ('pending','pending_provider','sent','skipped_provider_not_configured'))`;
    const recentSql = `EXISTS (SELECT 1 FROM notification_deliveries d
      JOIN notifications n ON n.id=d.notification_id
      WHERE d.user_id=? AND n.order_id=? AND n.id<>?
        AND d.status IN ('pending','pending_provider','sent','skipped_provider_not_configured')
        AND d.created_at>? AND d.created_at<=?)`;
    const guardParams = [userId, orderId, notificationId, NOTIFICATION_ORDER_PUSH_CAP,
      userId, orderId, notificationId, threshold, stamp];
    return {
      statusSql: `CASE WHEN ${countSql}>=? THEN 'suppressed' WHEN ${recentSql} THEN 'batched' ELSE ? END`,
      statusParams: [...guardParams, plan.status],
      errorSql: `CASE WHEN ${countSql}>=? THEN 'order_cap' WHEN ${recentSql} THEN 'order_coalesce' ELSE ? END`,
      errorParams: [...guardParams, plan.lastError],
    };
  }
  async notifyStatements(userId, title, body, orderId = null, guard = null) {
    if (!userId) return [];
    const notificationId = newId('ntf'); const stamp = nowIso();
    const category = notificationCategory(title, orderId);
    const plan = this.notificationDeliveryPlan(
      await this.notificationDecision(userId, category, stamp, title, orderId));
    const devices = await this.db.all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId);
    const delivery = this.notificationDeliveryExpressions(
      userId, title, orderId, category, plan, stamp, notificationId);
    return [
      [`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at) SELECT ?,?,?,?,?,?,0,?${guard ? ` WHERE ${guard.sql}` : ''}`,
        [notificationId, userId, title, body, orderId, category, stamp, ...(guard?.params || [])]],
      ...devices.map((device) => [`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at)
        SELECT ?,?,?,?, 'fcm', ${delivery.statusSql},0,?,${delivery.errorSql},?,?
        WHERE EXISTS (SELECT 1 FROM notifications WHERE id=?)`,
        [newId('dlv'), notificationId, userId, device.id, ...delivery.statusParams,
          plan.nextAttemptAt, ...delivery.errorParams, stamp, stamp, notificationId]]),
    ];
  }
  async audit(actorId, entity, entityId, action, metadata = {}) {
    await this.db.run(
      'INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      newId('aud'), actorId, entity, entityId, action, JSON.stringify(sanitizeMetadata(metadata)), nowIso(),
    );
  }
  // Incident kill switches: read fresh from system_settings on every
  // guarded write (no cache), so a developer pause takes effect on the
  // next request without a deploy.
  async incidentSwitch(name) {
    return incidentSwitchState(name, await this.db.one(
      'SELECT value,updated_by,updated_at FROM system_settings WHERE key=?',
      INCIDENT_SWITCHES[name].key));
  }
  async incidentSwitches() {
    const states = [];
    for (const name of Object.keys(INCIDENT_SWITCHES)) states.push(await this.incidentSwitch(name));
    return states;
  }
  async assertIncidentOpen(name) {
    const state = await this.incidentSwitch(name);
    if (state.paused) {
      const error = httpError(503, INCIDENT_SWITCHES[name].message, `incident_${name}_paused`);
      error.incidentSwitch = name; throw error;
    }
    return state;
  }
  async notify(userId, title, body, orderId = null) {
    if (!userId) return null;
    const notificationId = newId('ntf'); const stamp = nowIso();
    const category = notificationCategory(title, orderId);
    const plan = this.notificationDeliveryPlan(
      await this.notificationDecision(userId, category, stamp, title, orderId));
    await this.db.run(
      'INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at) VALUES(?,?,?,?,?,?,0,?)',
      notificationId, userId, title, body, orderId, category, stamp,
    );
    const devices = await this.db.all("SELECT id FROM push_devices WHERE user_id=? AND status='active'", userId);
    const delivery = this.notificationDeliveryExpressions(
      userId, title, orderId, category, plan, stamp, notificationId);
    for (const device of devices) {
      await this.db.run(`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at)
        VALUES(?,?,?,?, 'fcm', ${delivery.statusSql},0,?,${delivery.errorSql},?,?)`,
        newId('dlv'), notificationId, userId, device.id, ...delivery.statusParams,
        plan.nextAttemptAt, ...delivery.errorParams, stamp, stamp);
    }
    return notificationId;
  }
  purchaseView(purchase) {
    if (!purchase) return null;
    // fulfillment_token is an internal claim guard, never client data.
    const { fulfillment_token: _fulfillmentToken, ...safePurchase } = purchase;
    return { ...safePurchase, checkout: {
      // pending_provider only with a real checkout (id/url); legacy
      // credentials-only rows read as manual review (Node parity).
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
      nextAction: purchase.status !== 'pending' ? 'none' : purchase.checkout_url ? 'redirect_to_provider' : 'awaiting_confirmation',
    } };
  }
  cleanPurchaseReference(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  }
  // Card privacy: a transfer reference must never carry a full card
  // number (13-19 digits passing Luhn) or a CVV/CVC label, for any role.
  looksLikeCardSecret(value) {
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
  }
  validPurchaseReference(value) {
    return value.length >= 4 && value.length <= 120
      && !/[\u0000-\u001f\u007f]/.test(value) && !this.looksLikeCardSecret(value);
  }
  purchaseNotificationStatements(purchase, token, title, body, stamp) {
    const notificationId = newId('ntf');
    const deliveryStatus = this.providers.push.configured ? 'pending_provider' : 'skipped_provider_not_configured';
    return [
      [`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
        SELECT ?,captain_id,?,?,NULL,'account',0,? FROM point_purchases WHERE id=? AND fulfillment_token=?`,
        [notificationId, title, body, stamp, purchase.id, token]],
      [`INSERT OR IGNORE INTO notification_deliveries
        (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
        SELECT lower(hex(randomblob(16))),?,?,d.id,'fcm',?,0,?,?
        FROM push_devices d JOIN point_purchases p ON p.captain_id=d.user_id
        WHERE p.id=? AND p.fulfillment_token=? AND d.status='active'
          AND EXISTS (SELECT 1 FROM notifications n WHERE n.id=? AND n.user_id=d.user_id)`,
        [notificationId, purchase.captain_id, deliveryStatus, stamp, stamp, purchase.id, token, notificationId]],
    ];
  }
  async expirePointPurchases(purchaseId = null) {
    const stamp = nowIso();
    const rows = purchaseId
      ? await this.db.all("SELECT * FROM point_purchases WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?", purchaseId, stamp)
      : await this.db.all("SELECT * FROM point_purchases WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=? LIMIT 200", stamp);
    let expired = 0;
    for (const purchase of rows) {
      const result = await this.transitionPointPurchase(purchase, null, 'expire', {
        reason: 'purchase_expired', method: 'system_expiry',
      });
      if (result.changed) expired += 1;
    }
    return expired;
  }
  // Node parity: settle explicit held points (spent part of a disputed/
  // refunded purchase) from a fresh point credit before it is spendable.
  async offsetHeldPoints(captainId, creditPoints, actorId, sourceReference) {
    let remaining = Math.max(0, Math.floor(Number(creditPoints) || 0));
    if (!remaining) return 0;
    const held = await this.db.all(`SELECT id, held_points FROM point_purchases
      WHERE captain_id=? AND held_points>0 ORDER BY created_at ASC, id ASC`, captainId);
    let settled = 0;
    for (const row of held) {
      if (!remaining) break;
      const take = Math.min(remaining, Number(row.held_points) || 0);
      if (!take) continue;
      const stamp = nowIso();
      const token = newId('ful');
      const results = await this.db.batch([
        [`UPDATE point_purchases SET held_points=held_points-?, clawed_points=clawed_points+?,
            fulfillment_token=?, updated_at=? WHERE id=? AND held_points>=?
            AND EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=? AND balance>=?)`,
          [take, take, token, stamp, row.id, take, captainId, take]],
        [`UPDATE point_wallets SET balance=balance-? WHERE captain_id=?
          AND EXISTS (SELECT 1 FROM point_purchases WHERE id=? AND fulfillment_token=?)`,
          [take, captainId, row.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_held_offset',0,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('led'), `point_purchase_held_offset:${row.id}:${token}`,
            await ledgerMetadataJson({ points: take, sourceReference, unit: 'EGP', pointsUnit: 'negotiation_points' }),
            stamp, row.id, token]],
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,'point_purchase',id,'held_points_settled',?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('aud'), actorId,
            JSON.stringify(sanitizeMetadata({ captainId, settledPoints: take, sourceReference })),
            stamp, row.id, token]],
      ]);
      if (changesOf(results?.[0]) > 0) { remaining -= take; settled += take; }
    }
    if (settled) await this.notify(captainId, 'تسوية نقاط معلقة',
      `اتسوّت ${settled} نقطة كانت معلقة من شراء متنازع عليه أو مسترد من نقاطك الجديدة.`);
    return settled;
  }
  async confirmPointPurchase(purchase, actorId, method, reference = null) {
    await this.expirePointPurchases(purchase.id);
    const current = await this.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current || !['pending', 'disputed'].includes(current.status) || current.confirmed_at) return false;
    const transferReference = method === 'manual_admin_fallback' ? this.cleanPurchaseReference(reference) : null;
    if (method === 'manual_admin_fallback' && !this.validPurchaseReference(transferReference)) {
      throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
    }
    if (transferReference && current.payment_reference
      && this.cleanPurchaseReference(current.payment_reference) !== transferReference) {
      throw httpError(409, 'مرجع التحويل لا يطابق مرجع طلب الشراء', 'transfer_reference_mismatch');
    }
    const captain = await this.db.one('SELECT status,deleted_at FROM users WHERE id=?', current.captain_id);
    if (!captain || captain.status !== 'active' || captain.deleted_at) {
      throw httpError(403, 'لا يمكن إضافة نقاط لحساب غير نشط', 'account_not_active');
    }
    if (transferReference && await this.db.one(
      'SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, current.id)) {
      throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
    }
    const stamp = nowIso();
    const token = newId('ful');
    // One D1 batch: conditional claim (status/expiry/active account/unique
    // transfer reference) + wallet + ledger + audit + notification/outbox.
    // Every later statement is gated by this attempt's fulfillment_token, so
    // a concurrent loser or a batch failure credits nothing.
    try {
      const results = await this.db.batch([
        [`UPDATE point_purchases
          SET status='confirmed', confirmed_by=?, payment_reference=COALESCE(payment_reference,?),
              transfer_reference=COALESCE(?,transfer_reference), provider_status=?, confirmed_at=?, updated_at=?,
              status_reason=NULL, disputed_at=NULL, fulfillment_token=?
          WHERE id=? AND status IN ('pending','disputed') AND confirmed_at IS NULL
            AND (expires_at IS NULL OR expires_at>?)
            AND EXISTS (SELECT 1 FROM users WHERE id=point_purchases.captain_id AND status='active' AND deleted_at IS NULL)
            AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM point_purchases other WHERE other.transfer_reference=? AND other.id<>point_purchases.id))`,
          [actorId, transferReference || reference, transferReference, method, stamp, stamp, token,
            current.id, stamp, transferReference, transferReference]],
        [`INSERT INTO point_wallets(captain_id,balance)
          SELECT captain_id,points FROM point_purchases WHERE id=? AND fulfillment_token=?
          ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
          [current.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_purchase',-amount,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('led'), `point_purchase:${current.id}`,
            await ledgerMetadataJson({ points: current.points, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp, current.id, token]],
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,'point_purchase',id,'fulfilled',?,? FROM point_purchases
          WHERE id=? AND fulfillment_token=?`,
          [newId('aud'), actorId, JSON.stringify(sanitizeMetadata({ points: current.points, amount: current.amount, method })), stamp, current.id, token]],
        ...this.purchaseNotificationStatements(current, token, 'تمت إضافة نقاط التفاوض',
          `أُضيفت ${current.points} نقطة إلى رصيدك.`, stamp),
      ]);
      if (changesOf(results?.[0]) > 0) {
        await this.offsetHeldPoints(current.captain_id, current.points, actorId, `point_purchase:${current.id}`);
        return true;
      }
      return false;
    } catch (error) {
      if (transferReference && await this.db.one(
        'SELECT id FROM point_purchases WHERE transfer_reference=? AND id<>?', transferReference, current.id)) {
        throw httpError(409, 'مرجع التحويل مستخدم في طلب شراء آخر', 'transfer_reference_reused');
      }
      throw error;
    }
  }
  async transitionPointPurchase(purchase, actorId, action, { reason = null, reference = null, method = 'manual_admin_fallback' } = {}) {
    if (action !== 'expire') await this.expirePointPurchases(purchase.id);
    const current = await this.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
    if (!current) return { changed: false, purchase: null };
    const stamp = nowIso();
    const cleanReason = String(reason || '').trim().slice(0, 500) || null;
    const token = newId('ful');
    const clawedBefore = Number(current.clawed_points) || 0;
    const auditStatement = (auditAction, metadata) => [
      `INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
       SELECT ?,?,'point_purchase',id,?,?,? FROM point_purchases WHERE id=? AND fulfillment_token=?`,
      [newId('aud'), actorId, auditAction, JSON.stringify(sanitizeMetadata(metadata)), stamp, current.id, token]];
    const clawUnused = async () => {
      const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', current.captain_id) || { balance: 0 };
      const remaining = Math.max(0, current.points - clawedBefore);
      const claw = Math.min(Math.max(0, Number(wallet.balance) || 0), remaining);
      return { claw, held: remaining - claw };
    };
    if (action === 'refund') {
      const transferReference = method === 'manual_admin_fallback' ? this.cleanPurchaseReference(reference) : null;
      if (method === 'manual_admin_fallback' && !this.validPurchaseReference(transferReference)) {
        throw httpError(422, 'مرجع تحويل الاسترداد مطلوب', 'transfer_reference_required');
      }
      if (!['confirmed', 'disputed'].includes(current.status) || !current.confirmed_at) {
        return { changed: false, purchase: current };
      }
      const { claw, held } = await clawUnused();
      const results = await this.db.batch([
        [`UPDATE point_purchases SET status='refunded', provider_status=?, status_reason=?,
          refunded_at=?, disputed_at=NULL, clawed_points=?, held_points=?, updated_at=?, fulfillment_token=?
          WHERE id=? AND status IN ('confirmed','disputed') AND confirmed_at IS NOT NULL AND clawed_points=?
            AND (?=0 OR EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=point_purchases.captain_id AND balance>=?))`,
          [method === 'provider_webhook' ? 'provider_refunded' : 'manual_refunded', cleanReason, stamp,
            clawedBefore + claw, held, stamp, token, current.id, clawedBefore, claw, claw]],
        [`UPDATE point_wallets SET balance=balance-? WHERE captain_id=?
          AND EXISTS (SELECT 1 FROM point_purchases WHERE id=? AND fulfillment_token=?)`,
          [claw, current.captain_id, current.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_refund',amount,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=?`,
          [newId('led'), `point_purchase_refund:${current.id}`,
            await ledgerMetadataJson({ points: claw, totalPoints: current.points, heldPoints: held, method, transferReference, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp, current.id, token]],
        auditStatement('refunded', { captainId: current.captain_id, points: current.points, amount: current.amount,
          clawedPoints: clawedBefore + claw, heldPoints: held, method, reason: cleanReason }),
        ...this.purchaseNotificationStatements(current, token, 'تم استرداد شراء النقاط', held
          ? `خُصمت ${claw} نقطة غير مستخدمة بعد استرداد مبلغ الشراء، و${held} نقطة مستخدمة معلقة هتتسوى من نقاطك الجاية.`
          : `خُصمت ${claw} نقطة بعد استرداد مبلغ الشراء.`, stamp),
      ]);
      return { changed: changesOf(results?.[0]) > 0,
        purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id), heldPoints: held };
    }
    if (action === 'dispute' && current.status === 'confirmed' && current.confirmed_at) {
      const { claw, held } = await clawUnused();
      const results = await this.db.batch([
        [`UPDATE point_purchases SET status='disputed', provider_status=?, status_reason=?,
          disputed_at=COALESCE(disputed_at,?), clawed_points=?, held_points=?, updated_at=?, fulfillment_token=?
          WHERE id=? AND status='confirmed' AND confirmed_at IS NOT NULL AND clawed_points=?
            AND (?=0 OR EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=point_purchases.captain_id AND balance>=?))`,
          [method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed', cleanReason, stamp,
            clawedBefore + claw, held, stamp, token, current.id, clawedBefore, claw, claw]],
        [`UPDATE point_wallets SET balance=balance-? WHERE captain_id=?
          AND EXISTS (SELECT 1 FROM point_purchases WHERE id=? AND fulfillment_token=?)`,
          [claw, current.captain_id, current.id, token]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_clawback',0,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=? AND ? > 0`,
          [newId('led'), `point_purchase_clawback:${current.id}:${stamp}`,
            await ledgerMetadataJson({ points: claw, totalPoints: current.points, heldPoints: held, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp, current.id, token, claw]],
        auditStatement('disputed', { captainId: current.captain_id, points: current.points, amount: current.amount,
          clawedPoints: clawedBefore + claw, heldPoints: held, method, reason: cleanReason }),
        ...this.purchaseNotificationStatements(current, token, 'مراجعة شراء النقاط', held
          ? `شراء النقاط قيد المراجعة بسبب نزاع على الدفع. اتخصمت ${claw} نقطة غير مستخدمة، و${held} نقطة مستخدمة معلقة لحد قرار المراجعة.`
          : `شراء النقاط قيد المراجعة بسبب نزاع على الدفع، واتخصمت ${claw} نقطة غير مستخدمة لحد قرار المراجعة.`, stamp),
      ]);
      return { changed: changesOf(results?.[0]) > 0,
        purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id), heldPoints: held };
    }
    if (action === 'resolve') {
      if (current.status !== 'disputed' || !current.confirmed_at) return { changed: false, purchase: current };
      const heldBefore = Number(current.held_points) || 0;
      const results = await this.db.batch([
        [`UPDATE point_purchases SET status='confirmed', provider_status=?, status_reason=NULL,
          disputed_at=NULL, clawed_points=0, held_points=0, updated_at=?, fulfillment_token=?
          WHERE id=? AND status='disputed' AND confirmed_at IS NOT NULL AND clawed_points=? AND held_points=?`,
          [method === 'provider_webhook' ? 'provider_confirmed' : 'manual_resolved', stamp, token,
            current.id, clawedBefore, heldBefore]],
        [`INSERT INTO point_wallets(captain_id,balance) SELECT captain_id,? FROM point_purchases
          WHERE id=? AND fulfillment_token=? AND ? > 0
          ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
          [clawedBefore, current.id, token, clawedBefore]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,captain_id,NULL,'negotiation_points_release',0,?,?,?
          FROM point_purchases WHERE id=? AND fulfillment_token=? AND ? > 0`,
          [newId('led'), `point_purchase_release:${current.id}:${stamp}`,
            await ledgerMetadataJson({ points: clawedBefore, heldPointsCleared: heldBefore, method, unit: 'EGP', pointsUnit: 'negotiation_points' }), stamp, current.id, token, clawedBefore]],
        auditStatement('dispute_resolved_confirmed', { captainId: current.captain_id, points: current.points,
          amount: current.amount, releasedPoints: clawedBefore, heldPointsCleared: heldBefore, method, reason: cleanReason }),
        ...this.purchaseNotificationStatements(current, token, 'اتأكد شراء النقاط',
          `خلصت مراجعة نزاع شراء النقاط ورجع الشراء مؤكدًا${clawedBefore ? `، ورجعت ${clawedBefore} نقطة لرصيدك` : ''}.`, stamp),
      ]);
      return { changed: changesOf(results?.[0]) > 0,
        purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id) };
    }
    const rules = {
      reject: { from: ['pending', 'disputed'], credited: false, status: 'rejected', providerStatus: method === 'provider_webhook' ? 'provider_rejected' : 'admin_rejected' },
      fail: { from: ['pending', 'disputed'], credited: false, status: 'failed', providerStatus: method === 'provider_webhook' ? 'provider_failed' : 'admin_failed' },
      expire: { from: ['pending'], credited: false, status: 'expired', providerStatus: 'expired' },
      dispute: { from: ['pending'], credited: false, status: 'disputed', providerStatus: method === 'provider_webhook' ? 'provider_disputed' : 'manual_disputed' },
    };
    const rule = rules[action];
    if (!rule || !rule.from.includes(current.status) || (rule.credited === false && current.confirmed_at)) {
      return { changed: false, purchase: current };
    }
    const messages = {
      rejected: ['رُفض طلب شراء النقاط', 'لم تُضف نقاط لأن طلب الشراء رُفض بعد المراجعة.'],
      failed: ['فشل شراء النقاط', 'لم يكتمل دفع نقاط التفاوض ولم تُضف نقاط.'],
      expired: ['انتهى طلب شراء النقاط', 'انتهت مهلة طلب شراء النقاط دون تأكيد دفع.'],
      disputed: ['مراجعة شراء النقاط', 'طلب شراء النقاط قيد المراجعة بسبب نزاع على الدفع.'],
    }[rule.status];
    const results = await this.db.batch([
      [`UPDATE point_purchases SET status=?, provider_status=?, status_reason=?,
        disputed_at=CASE WHEN ?='disputed' THEN COALESCE(disputed_at,?) ELSE disputed_at END,
        updated_at=?, fulfillment_token=?
        WHERE id=? AND status IN (${rule.from.map(() => '?').join(',')})
          AND (? IS NULL OR (?=0 AND confirmed_at IS NULL))`,
        [rule.status, rule.providerStatus, cleanReason, rule.status, stamp, stamp, token,
          current.id, ...rule.from, rule.credited, rule.credited]],
      auditStatement(rule.status, { captainId: current.captain_id, points: current.points,
        amount: current.amount, method, reason: cleanReason }),
      ...this.purchaseNotificationStatements(current, token, messages[0], messages[1], stamp),
    ]);
    return { changed: changesOf(results?.[0]) > 0,
      purchase: await this.db.one('SELECT * FROM point_purchases WHERE id=?', current.id) };
  }
  async flag(userId, orderId, reason, severity = 'medium') {
    await this.db.run(
      'INSERT INTO fraud_flags VALUES(?,?,?,?,?,?,?)',
      newId('flg'), userId, orderId, reason, severity, 'open', nowIso(),
    );
  }
  // Fraud review signals (Node parity): strong-identity/pattern evidence
  // for a human decision, never an automatic ban/block and never based
  // on a shared device, network or IP. Only a SHA-256 of the shared
  // value is stored; the flag is deduped per user+reason per day.
  async recordFraudSignal({ userId, relatedUserId = null, type, hashValue = null,
    severity = 'medium', details = {}, flagReason = null, orderId = null }) {
    if (relatedUserId && hashValue) {
      await this.db.run(`INSERT OR IGNORE INTO account_risk_signals
        (id,user_id,related_user_id,signal_type,signal_hash,severity,status,details,created_at)
        VALUES(?,?,?,?,?,?,'open',?,?)`,
        newId('risk'), userId, relatedUserId, type,
        await sha256Hex(`${type}:${hashValue}`), severity,
        JSON.stringify(details), nowIso());
    }
    if (flagReason) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const open = await this.db.one(`SELECT id FROM fraud_flags WHERE user_id=? AND reason=?
        AND status='open' AND created_at>=? LIMIT 1`, userId, flagReason, since);
      if (!open) await this.flag(userId, orderId, flagReason, severity);
    }
  }
  csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f\u007f]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }
  toCsv(rows, columns) {
    return [columns.join(','), ...rows.map((row) => columns.map((c) => this.csvCell(row[c])).join(','))].join('\n');
  }
  async feeTiers() {
    if (!this._feeTiers) {
      const rows = await this.db.all(
        'SELECT * FROM fee_tiers WHERE active=1 ORDER BY min_fare',
      );
      this._feeTiers = rows.map((t) => ({
        id: t.id, minFare: t.min_fare, maxFare: t.max_fare, fee: t.fee, createdAt: t.created_at,
      }));
    }
    return this._feeTiers;
  }
  async userStats(userId, role = null, accountRow = null) {
    const account = accountRow || await this.db.one('SELECT * FROM users WHERE id=?', userId) || {};
    const effectiveRole = role || account.role || 'customer';
    const [core, counterpartyRows, ratingRows, incidentRows, timed, recentActivity] = await Promise.all([
      this.db.one(`SELECT
        (SELECT COUNT(*) FROM orders WHERE captain_id=? AND status='completed') completed,
        (SELECT COUNT(*) FROM orders WHERE customer_id=? AND status='completed') customer_completed,
        (SELECT COUNT(*) FROM orders WHERE captain_id=?) assigned,
        (SELECT COUNT(*) FROM orders WHERE customer_id=?) created_orders,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=? AND ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='cancelled') self_cancelled,
        (SELECT COUNT(*) FROM orders WHERE cancelled_by=? AND ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='cancelled' AND captain_id IS NOT NULL) late_cancelled,
        (SELECT COUNT(*) FROM complaints WHERE against_id=? AND status='proven') proven_complaints,
        (SELECT COUNT(*) FROM trust_incidents WHERE user_id=? AND status IN ('reported','under_review')) pending_incidents,
        (SELECT COUNT(*) FROM audit_log WHERE actor_id=? AND entity='order' AND action LIKE 'status:%') stage_transitions`,
      userId, userId, userId, userId, userId, userId, userId, userId, userId, userId, userId),
      effectiveRole === 'captain'
        ? this.db.all("SELECT customer_id counterparty, COUNT(*) c FROM orders WHERE captain_id=? AND status='completed' GROUP BY customer_id", userId)
        : this.db.all("SELECT captain_id counterparty, COUNT(*) c FROM orders WHERE customer_id=? AND status='completed' AND captain_id IS NOT NULL GROUP BY captain_id", userId),
      this.db.all(`SELECT r.rater_id, COUNT(*) c, SUM(r.stars) total
      FROM ratings r JOIN orders o ON o.id=r.order_id
      WHERE r.ratee_id=? AND o.status='completed'
        AND ${effectiveRole === 'captain' ? 'o.captain_id' : 'o.customer_id'}=r.ratee_id
        AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
          OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
      GROUP BY r.rater_id`, userId, nowIso()),
      this.db.all("SELECT severity, COUNT(*) c FROM trust_incidents WHERE user_id=? AND status='proven' GROUP BY severity", userId),
      // promised_minutes is the customer's wished-for time, not a captain
      // promise or ETA, so it never feeds trust punctuality.
      [],
      this.db.one(`SELECT COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE ${effectiveRole === 'captain' ? 'captain_id' : 'customer_id'}=? AND status='completed'
        AND completed_at IS NOT NULL AND completed_at>=?`, userId, new Date(Date.now() - 90 * 86400000).toISOString()),
    ]);
    const completed = { c: core.completed }; const customerCompleted = { c: core.customer_completed };
    const assigned = { c: core.assigned }; const createdOrders = { c: core.created_orders };
    const selfCancelled = { c: core.self_cancelled }; const lateCancelled = { c: core.late_cancelled };
    const proven = { c: core.proven_complaints }; const pending = { c: core.pending_incidents };
    const stageTransitions = { c: effectiveRole === 'captain' ? core.stage_transitions : 0 };
    const roleCompletedOrders = effectiveRole === 'captain' ? completed.c : customerCompleted.c;
    const effectiveCompletedOrders = counterpartyRows.reduce((sum, row) => sum + Math.min(row.c, 3) + Math.max(0, row.c - 3) * 0.25, 0);
    const ratingsCount = ratingRows.reduce((sum, row) => sum + row.c, 0);
    const rawRatingSum = ratingRows.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const weightedRating = ratingRows.reduce((acc, row) => {
      const full = Math.min(row.c, 3); const extra = Math.max(0, row.c - 3);
      const average = row.c ? Number(row.total || 0) / row.c : 0;
      acc.sum += average * (full + extra * 0.25); acc.count += full + extra * 0.25; return acc;
    }, { sum: 0, count: 0 });
    const provenIncidents = { minor: 0, medium: 0, serious: 0 };
    for (const row of incidentRows) if (Object.hasOwn(provenIncidents, row.severity)) provenIncidents[row.severity] = row.c;
    const incidentTotal = provenIncidents.minor + provenIncidents.medium + provenIncidents.serious;
    if (proven.c > incidentTotal) provenIncidents.medium += proven.c - incidentTotal;
    const onTimeOrders = timed.filter((o) => (new Date(o.completed_at) - new Date(o.created_at)) / 60000 <= o.promised_minutes).length;
    const denominator = roleCompletedOrders + selfCancelled.c;
    return {
      completedOrders: completed.c, customerCompletedOrders: customerCompleted.c, roleCompletedOrders,
      effectiveCompletedOrders: Math.round(effectiveCompletedOrders * 100) / 100,
      distinctCounterparties: counterpartyRows.length, recentCompletedOrders90d: recentActivity?.c || 0, lastCompletedAt: recentActivity?.last_completed_at || null, assignedOrders: assigned.c, createdOrders: createdOrders.c,
      averageRating: ratingsCount ? Math.round((rawRatingSum / ratingsCount) * 100) / 100 : 0,
      ratingsCount, effectiveRatingsCount: Math.round(weightedRating.count * 100) / 100,
      ratingSum: Math.round(weightedRating.sum * 100) / 100, distinctRaters: ratingRows.length,
      selfCancellations: selfCancelled.c, lateCancellations: lateCancelled.c,
      cancellationRate: denominator ? selfCancelled.c / denominator : 0,
      timedOrders: timed.length, onTimeOrders, lateOrders: timed.length - onTimeOrders,
      onTimeRate: timed.length ? onTimeOrders / timed.length : null, stageTransitions: stageTransitions.c,
      provenComplaints: proven.c, provenIncidents, pendingIncidents: pending.c,
      verifiedIdentity: account.verification_status === 'verified', phoneVerified: Boolean(account.phone_verified_at),
      accountAgeDays: account.created_at ? Math.max(0, Math.floor((Date.now() - new Date(account.created_at)) / 86400000)) : 0,
      probationUntil: account.trust_probation_until || null, trustRestriction: account.trust_restriction || 'none',
      trustRestrictionReason: account.trust_restriction_reason || null, purchasedPointsExcluded: true,
    };
  }
  // DB-11/DB-12: batch stats for many users in a constant number of queries
  // (json_each carries the id list in one bind, so D1's variable limit is
  // never approached). Same formulas as userStats; keyed `${id}|${role}`.
  async userStatsBatch(entries) {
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
    const [coreRows, captainCounterparties, customerCounterparties, ratingRows, incidentRows, timedRows, recentCaptain, recentCustomer] = await Promise.all([
      this.db.all(`SELECT u.id uid,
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
        FROM users u WHERE u.id ${inIds}`, idsJson),
      this.db.all(`SELECT captain_id uid, customer_id counterparty, COUNT(*) c FROM orders
        WHERE captain_id ${inIds} AND status='completed' GROUP BY captain_id, customer_id`, idsJson),
      this.db.all(`SELECT customer_id uid, captain_id counterparty, COUNT(*) c FROM orders
        WHERE customer_id ${inIds} AND status='completed' AND captain_id IS NOT NULL GROUP BY customer_id, captain_id`, idsJson),
      this.db.all(`SELECT r.ratee_id uid, r.rater_id,
          CASE WHEN o.captain_id=r.ratee_id THEN 'captain' ELSE 'customer' END ratee_role,
          COUNT(*) c, SUM(r.stars) total
        FROM ratings r JOIN orders o ON o.id=r.order_id
        WHERE r.ratee_id ${inIds} AND o.status='completed'
          AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
            OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
        GROUP BY r.ratee_id, ratee_role, r.rater_id`, idsJson, nowIso()),
      this.db.all(`SELECT user_id uid, severity, COUNT(*) c FROM trust_incidents
        WHERE user_id ${inIds} AND status='proven' GROUP BY user_id, severity`, idsJson),
      this.db.all(`SELECT captain_id uid, 0 timed,
          0 on_time
        FROM orders WHERE captain_id ${inIds} AND status='completed' AND 0 GROUP BY captain_id`, idsJson),
      this.db.all(`SELECT captain_id uid, COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE captain_id ${inIds} AND status='completed' AND completed_at IS NOT NULL AND completed_at>=?
        GROUP BY captain_id`, idsJson, new Date(Date.now() - 90 * 86400000).toISOString()),
      this.db.all(`SELECT customer_id uid, COUNT(*) c, MAX(completed_at) last_completed_at FROM orders
        WHERE customer_id ${inIds} AND status='completed' AND completed_at IS NOT NULL AND completed_at>=?
        GROUP BY customer_id`, idsJson, new Date(Date.now() - 90 * 86400000).toISOString()),
    ]);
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
  trustForUser(user, stats, audience = 'counterparty') {
    const trust = trustProfile(stats, user.role);
    return audience === 'private' ? trust : publicTrustProfile(trust);
  }
  activeTrustRestriction(user) {
    if (!user?.trust_probation_until || new Date(user.trust_probation_until) <= new Date()) return null;
    return { until: user.trust_probation_until, restriction: user.trust_restriction || 'monitoring',
      reason: user.trust_restriction_reason || null, limitedPurchaseEgp: TRUST_LIMITED_PURCHASE_EGP };
  }
  assertTrustAllowsOrderValue(user, purchaseEstimate, actorLabel = 'الحساب') {
    const restriction = this.activeTrustRestriction(user);
    if (!restriction) return;
    if (restriction.restriction === 'orders_paused') {
      const error = httpError(403, `${actorLabel} تحت المتابعة وموقوف مؤقتًا عن الطلبات حتى ${restriction.until}`);
      error.code = 'trust_orders_paused'; error.trustRestriction = restriction; throw error;
    }
    if (restriction.restriction === 'limited_value' && Number(purchaseEstimate || 0) > TRUST_LIMITED_PURCHASE_EGP) {
      const error = httpError(403, `أثناء فترة المتابعة الحد الأقصى لقيمة المشتريات ${TRUST_LIMITED_PURCHASE_EGP} جنيه حتى ${restriction.until}`);
      error.code = 'trust_limited_value'; error.trustRestriction = restriction; throw error;
    }
  }
  trustIncidentView(row) {
    return row ? { id: row.id, userId: row.user_id, reporterId: row.reporter_id, orderId: row.order_id,
      complaintId: row.complaint_id, type: row.type, severity: row.severity, status: row.status,
      details: row.details, evidenceNote: row.evidence_note, reviewNote: row.review_note,
      reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at, probationUntil: row.probation_until,
      restriction: row.restriction, createdAt: row.created_at, updatedAt: row.updated_at,
      ...(row.user_name !== undefined ? { userName: row.user_name,
        reporterName: row.reporter_name || null,
        orderStatus: row.order_status || null } : {}) } : null;
  }
  async createTrustIncidentFromComplaint(complaint, detailCategory = null) {
    if (!complaint?.against_id) return null;
    const existing = await this.db.one('SELECT * FROM trust_incidents WHERE complaint_id=?', complaint.id);
    if (existing) return existing;
    const classified = trustIncidentClassification(detailCategory || complaint.category);
    const incidentId = newId('inc');
    await this.db.run(`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'reported',?,?,?)`, incidentId, complaint.against_id, complaint.reporter_id,
      complaint.order_id || null, complaint.id, classified.type, classified.severity, complaint.details, nowIso(), nowIso());
    await this.audit(complaint.reporter_id, 'trust_incident', incidentId, 'reported', { complaintId: complaint.id, type: classified.type, severity: classified.severity });
    return this.db.one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
  }
  // Trust order suspension lives in its own columns, separate from the
  // independent safety/admin order suspension: rejecting/resolving/lifting
  // a trust incident recomputes only the trust columns (in SQL, inside the
  // same D1 batch as the decision) and never clears an independent pause.
  trustUserRecomputeStatement(userId, pauseUntil = null, guard = null) {
    const stamp = nowIso();
    const paused = `EXISTS (SELECT 1 FROM trust_incidents WHERE user_id=users.id
      AND status='proven' AND restriction='orders_paused')`;
    const strongest = `(SELECT restriction FROM trust_incidents WHERE user_id=users.id
      AND status='proven' AND probation_until IS NOT NULL AND probation_until>?
      ORDER BY CASE restriction WHEN 'orders_paused' THEN 3 WHEN 'limited_value' THEN 2 ELSE 1 END DESC,
      probation_until DESC LIMIT 1)`;
    const reason = `(SELECT review_note FROM trust_incidents WHERE user_id=users.id
      AND status='proven' AND probation_until IS NOT NULL AND probation_until>?
      ORDER BY CASE restriction WHEN 'orders_paused' THEN 3 WHEN 'limited_value' THEN 2 ELSE 1 END DESC,
      probation_until DESC LIMIT 1)`;
    return [`UPDATE users SET
      trust_probation_until=(SELECT MAX(probation_until) FROM trust_incidents
        WHERE user_id=users.id AND status='proven' AND probation_until IS NOT NULL AND probation_until>?),
      trust_restriction=COALESCE(${strongest},'none'),
      trust_restriction_reason=CASE WHEN ${strongest} IS NULL THEN NULL
        ELSE COALESCE(${reason},'فترة متابعة بعد واقعة مثبتة') END,
      trust_order_suspended_until=CASE WHEN NOT ${paused} THEN NULL
        WHEN ? IS NOT NULL AND (trust_order_suspended_until IS NULL OR trust_order_suspended_until<?) THEN ?
        ELSE trust_order_suspended_until END,
      trust_order_suspension_reason=CASE WHEN NOT ${paused} THEN NULL
        WHEN ? IS NOT NULL AND (trust_order_suspended_until IS NULL OR trust_order_suspended_until<?) THEN ?
        ELSE COALESCE(trust_order_suspension_reason,?) END,
      order_suspended_until=CASE WHEN NOT ${paused} AND (suspension_reason=? OR (suspension_reason=?
        AND NOT EXISTS (SELECT 1 FROM trust_incidents WHERE user_id=users.id AND type='safety'
          AND status IN ('reported','under_review')))) THEN NULL ELSE order_suspended_until END,
      suspension_reason=CASE WHEN NOT ${paused} AND (suspension_reason=? OR (suspension_reason=?
        AND NOT EXISTS (SELECT 1 FROM trust_incidents WHERE user_id=users.id AND type='safety'
          AND status IN ('reported','under_review')))) THEN NULL ELSE suspension_reason END
      WHERE id=?${guard ? ` AND ${guard.sql}` : ''}`,
      [stamp, stamp, stamp, stamp,
        pauseUntil, pauseUntil, pauseUntil,
        pauseUntil, pauseUntil, TRUST_ORDER_SUSPENSION_REASON, TRUST_ORDER_SUSPENSION_REASON,
        TRUST_ORDER_SUSPENSION_REASON, SAFETY_HOLD_REASON,
        TRUST_ORDER_SUSPENSION_REASON, SAFETY_HOLD_REASON,
        userId, ...(guard?.params || [])]];
  }
  async recomputeTrustProbation(userId) {
    await this.db.batch([this.trustUserRecomputeStatement(userId)]);
    const user = await this.db.one('SELECT trust_probation_until, trust_restriction FROM users WHERE id=?', userId);
    return user?.trust_probation_until
      ? { until: user.trust_probation_until, restriction: user.trust_restriction } : null;
  }
  // Statements for one incident decision; every dependent statement is
  // guarded on the incident row having actually transitioned in this
  // batch, so a concurrent decision cannot half-apply.
  async trustDecisionStatements(incident, admin, decision, body = {}, extraGuard = null) {
    // Transition matrix (Node parity): terminal correction only, no reopen/repeat.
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
      && !TRUST_INCIDENT_TYPES.includes(body.type)) throw httpError(422, 'نوع الواقعة غير صحيح');
    if (body.severity !== undefined && body.severity !== null && body.severity !== ''
      && !TRUST_SEVERITIES.includes(body.severity)) throw httpError(422, 'خطورة الواقعة غير صحيحة');
    const type = TRUST_INCIDENT_TYPES.includes(body.type) ? body.type : incident.type;
    const severity = TRUST_SEVERITIES.includes(body.severity) ? body.severity : incident.severity;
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
    let probationUntil = null; let restriction = 'none'; let pauseUntil = null;
    if (decision === 'proven') {
      const policy = trustProbationPolicy(type, severity);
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
        pauseUntil = new Date(Date.now() + pauseDays * 86400000).toISOString();
      }
    }
    const stamp = nowIso();
    const guard = { sql: `EXISTS (SELECT 1 FROM trust_incidents WHERE id=? AND status=? AND reviewed_at=? AND reviewed_by=?)`,
      params: [incident.id, decision, stamp, admin.id] };
    const combined = extraGuard
      ? { sql: `(${guard.sql}) AND (${extraGuard.sql})`, params: [...guard.params, ...(extraGuard.params || [])] }
      : guard;
    const statements = [
      [`UPDATE trust_incidents SET type=?, severity=?, status=?, evidence_note=COALESCE(?,evidence_note),
        review_note=?, reviewed_by=?, reviewed_at=?, probation_until=?, restriction=?, updated_at=?
        WHERE id=? AND status=?${extraGuard ? ` AND ${extraGuard.sql}` : ''}`,
        [type, severity, decision, evidenceNote || null,
          note || null, admin.id, stamp, probationUntil, restriction, stamp, incident.id, incident.status,
          ...(extraGuard?.params || [])]],
      this.trustUserRecomputeStatement(incident.user_id, pauseUntil, combined),
      this.auditStatement(admin.id, 'trust_incident', incident.id, `review:${decision}`,
        { userId: incident.user_id, type, severity, note }, combined),
      ...await this.notifyStatements(incident.user_id,
        decision === 'proven' ? 'قرار مراجعة واقعة الثقة' : 'انتهت مراجعة واقعة الثقة',
        decision === 'proven' ? `${note} فترة المتابعة حتى ${probationUntil}.` : note, incident.order_id, combined),
    ];
    if (incident.reporter_id && incident.reporter_id !== incident.user_id) {
      statements.push(...await this.notifyStatements(incident.reporter_id, 'قرار مراجعة الشكوى', note, incident.order_id, combined));
    }
    return { statements, guard, stamp, probationUntil, restriction };
  }
  async applyTrustIncidentDecision(incident, admin, decision, body = {}) {
    const { statements } = await this.trustDecisionStatements(incident, admin, decision, body);
    const results = await this.db.batch(statements);
    if (!changesOf(results[0])) throw httpError(409, 'الواقعة اتغيرت بقرار آخر؛ حدّث الصفحة وراجعها من جديد', 'trust_incident_changed');
    return this.trustIncidentView(await this.db.one('SELECT * FROM trust_incidents WHERE id=?', incident.id));
  }
  validGender(value) { return ['male', 'female'].includes(value) ? value : null; }
  orderSuspension(captain) {
    const candidates = [
      { until: captain?.order_suspended_until, reason: captain?.suspension_reason, source: 'safety_or_admin' },
      { until: captain?.trust_order_suspended_until, reason: captain?.trust_order_suspension_reason, source: 'trust' },
    ].filter((c) => c.until && new Date(c.until) > new Date())
      .sort((a, b) => new Date(b.until) - new Date(a.until));
    return candidates[0] || null;
  }
  normalizeCaptainVehicle(value) {
    const text = String(value || '').trim().toLowerCase();
    if (Object.hasOwn(RIDE_VEHICLE_CAPACITY, text)) return text;
    if (/موتوسيكل|موتسيكل|motorcycle|bike/.test(text)) return 'motorcycle';
    if (/ميكروباص|microbus|minibus/.test(text)) return 'microbus';
    if (/تاكسي|taxi/.test(text)) return 'taxi';
    if (/ملاكي|عربية|سيارة|private|car/.test(text)) return 'private_car';
    return null;
  }
  passengerGenderOf(order) {
    // Actual passenger only: never fall back to the account holder. A
    // legacy motorcycle order without passenger_gender fails closed.
    return this.validGender(order?.passenger_gender || order?.passengerGender);
  }
  isProhibitedMotorcycleRide(order, customer, captain) {
    const passengerGender = this.passengerGenderOf(order);
    return order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
      && passengerGender && this.validGender(captain?.gender) && captain.gender !== passengerGender;
  }
  effectivePreferredGender(order, customer) {
    return order?.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle' && this.passengerGenderOf(order)
      ? this.passengerGenderOf(order) : (order?.preferred_captain_gender || order?.preferredCaptainGender || 'any');
  }
  savedPassengerView(row) {
    return row ? { id: row.id, name: row.name, relationship: row.relationship, gender: row.gender, phone: row.phone || '', createdAt: row.created_at, updatedAt: row.updated_at } : null;
  }
  savedAddressView(row) {
    return row ? {
      id: row.id, label: row.label, kind: row.kind, address: row.address,
      lat: row.lat, lng: row.lng, pinConfirmed: Boolean(row.pin_confirmed),
      notes: row.notes || '', isDefault: Boolean(row.is_default),
      createdAt: row.created_at, updatedAt: row.updated_at,
    } : null;
  }
  recentPlacesFromOrders(rows, limit = 8) {
    const byKey = new Map();
    const add = (entry) => {
      if (!entry.address) return;
      const key = [entry.kind, entry.name, entry.address, entry.lat ?? '', entry.lng ?? ''].join('|').toLocaleLowerCase('ar-EG');
      const existing = byKey.get(key);
      if (existing) { existing.useCount += 1; return; }
      byKey.set(key, { ...entry, useCount: 1 });
    };
    for (const order of rows) {
      add({ kind: 'pickup', name: order.type === 'ride' ? order.pickup_address : order.place_name, address: order.pickup_address, lat: order.pickup_lat, lng: order.pickup_lng, pinConfirmed: Boolean(order.pickup_pin_confirmed), accuracy: order.pickup_accuracy ?? null, orderId: order.id, orderType: order.type, lastUsedAt: order.created_at });
      add({ kind: 'dropoff', name: order.dropoff_address, address: order.dropoff_address, lat: order.dropoff_lat, lng: order.dropoff_lng, pinConfirmed: Boolean(order.dropoff_pin_confirmed), accuracy: order.dropoff_accuracy ?? null, orderId: order.id, orderType: order.type, lastUsedAt: order.created_at });
    }
    return [...byKey.values()].sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)) || b.useCount - a.useCount)
      .slice(0, Math.max(1, Math.min(12, Number(limit) || 8)));
  }
  validateSavedPassenger(body) {
    const name = (boundedTextInput(body.name, 80) ?? '').replace(/\s+/g, ' ').trim();
    const relationship = body.relationship === undefined ? 'other' : (boundedTextInput(body.relationship, 30) ?? '');
    const gender = this.validGender(body.gender);
    if (body.phone !== undefined && body.phone !== null && typeof body.phone !== 'string') throw httpError(422, 'اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
    const phone = normalizeContactPhone(body.phone);
    if (name.length < 2) throw httpError(422, 'اكتب اسم الراكب');
    if (!['self','son','daughter','husband','wife','relative','other'].includes(relationship)) throw httpError(422, 'اختار صلة الراكب من القائمة');
    if (!gender) throw httpError(422, 'اختر نوع الراكب: راجل أو ست');
    if (phone && !/^\+?\d{10,15}$/.test(phone)) throw httpError(422, 'اكتب رقم هاتف الراكب صحيحًا أو سيبه فاضي');
    return { name, relationship, gender, phone };
  }
  captainMatchesPreference(order, customer, captain) {
    const pref = this.effectivePreferredGender(order, customer);
    return pref === 'any' || captain?.gender === pref;
  }
  parseCaptainVehicleInput(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const vehicle = this.normalizeCaptainVehicle(value);
    if (!vehicle) {
      const error = httpError(422, 'اختر وسيلة نقل صحيحة: تاكسي أو عربية ملاكي أو ميكروباص أو موتسيكل');
      error.code = 'captain_vehicle_invalid';
      throw error;
    }
    return vehicle;
  }
  async invalidatePendingCaptainOffers(captainId) {
    const changed = await this.db.run(
      "UPDATE offers SET status='rejected', updated_at=? WHERE captain_id=? AND status='pending'",
      nowIso(), captainId,
    );
    return changesOf(changed);
  }
  // Node parity: eligibility is rechecked from the captain's current row
  // at offer, acceptance and every stage transition; unknown legacy
  // vehicle values fail closed instead of matching every ride.
  async captainDocumentsExpiredOnly(captain) {
    if (!captain) return false;
    const state = await this.captainDocumentState(captain);
    return state.required.every((type) => ['approved','expired'].includes(state.statuses[type]))
      && state.required.some((type) => state.statuses[type] === 'expired');
  }
  async assertCaptainEligibleForOrder(order, customer, captain, options = {}) {
    if (!captain || captain.status !== 'active' || !hasGrantedRole(captain, 'captain')) {
      const error = httpError(403, 'هذا الكابتن غير مؤهل لتنفيذ الطلب الآن');
      error.code = 'captain_not_eligible';
      throw error;
    }
    // Node parity: observing expiry here stops new work even if no document
    // endpoint or cleanup ran first. An already-assigned order may finish
    // only when expiry is the sole required-document problem.
    const expiredOnly = await this.captainDocumentsExpiredOnly(captain);
    const mayFinishAssigned = options.allowExpiredDocumentContinuation === true
      && order?.captain_id === captain.id
      && ['captain_selected','en_route_pickup','arrived_pickup','awaiting_price_approval',
        'purchased_or_received','en_route_customer','delivered'].includes(order.status)
      && expiredOnly;
    if ((captain.verification_status !== 'verified' || expiredOnly) && !mayFinishAssigned) {
      const error = httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      error.code = 'captain_not_verified';
      throw error;
    }
    if (order.type === 'ride' && (order.ride_vehicle_type || order.vehicleType || 'taxi') === 'motorcycle'
        && !this.passengerGenderOf(order)) {
      const error = httpError(422, 'الطلب ناقص نوع الراكب الفعلي للموتسيكل؛ لا يمكن تنفيذه قبل تصحيحه');
      error.code = 'passenger_gender_missing';
      throw error;
    }
    if (!this.captainMatchesPreference(order, customer, captain)) {
      const error = httpError(403, 'هذا العرض لا يطابق نوع الكابتن الذي اخترته');
      error.code = 'captain_gender_preference_mismatch';
      throw error;
    }
    if (order.type === 'ride') {
      if (!this.validGender(captain.gender)) {
        const error = httpError(422, 'أكمل النوع في حسابك قبل قبول وصلني');
        error.code = 'captain_gender_missing';
        throw error;
      }
      const captainVehicle = this.normalizeCaptainVehicle(captain.vehicle_type);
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
  }
  async recordSafetyViolation(captain, order, action) {
    const reason = WASLNY_SAFETY_REASON;
    // Repeat during the same safety suspension does not extend it; a
    // shorter trust/admin suspension must not swallow the violation.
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
    const statements = [
      ['INSERT INTO safety_violations VALUES(?,?,?,?,?,?,?)',
        [newId('vio'), captain.id, order?.id || null, 'waslny_motorcycle_gender', reason, until, nowIso()]],
    ];
    if (!existingOrderUntil) {
      statements.push(['UPDATE users SET order_suspended_until=?, suspension_reason=? WHERE id=?', [until, reason, captain.id]]);
    }
    await this.db.batch(statements);
    await this.audit(captain.id, 'safety_violation', order?.id || captain.id, action, { reason, suspendedUntil: until });
    await this.flag(captain.id, order?.id || null, reason, 'high');
    await this.notify(captain.id, 'إيقاف استقبال الطلبات أسبوعًا', `${reason}. لن تستقبل أو تقبل أي طلب حتى ${until}.`, order?.id || null);
    return { until, reason };
  }

  async consentState(user){const required=user.role==='captain'?['privacy','captainGuide']:user.role==='customer'?['privacy','customerTerms']:[];const rows=await this.db.all('SELECT document,version,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at DESC',user.id);const accepted={};for(const r of rows)if(!accepted[r.document])accepted[r.document]={version:r.version,acceptedAt:r.accepted_at};const missing=required.filter(d=>!rows.some(r=>r.document===d&&r.version===LEGAL_DOCUMENTS[d].version));return{required,accepted,missing,needsConsent:missing.length>0,currentVersions:LEGAL_DOCUMENTS};}
  async recordConsent(userId,role,source){const docs=role==='captain'?['privacy','captainGuide']:role==='customer'?['privacy','customerTerms']:[];if(docs.length)await this.db.batch(docs.map(d=>['INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)',[newId('con'),userId,d,LEGAL_DOCUMENTS[d].version,source,nowIso()]]));}
  // Legal-consent gate (Node parity): reads, consent, export, account
  // deletion, auth/session exit, removing own saved data, support, and
  // cancelling/disputing/complaining about an active order stay open;
  // using the service requires accepting the current document versions.
  async requireLegalConsent(method,pathname){
    const user=this.user;
    if(!user||!['customer','captain'].includes(user.role))return;
    if(['GET','HEAD','OPTIONS','DELETE'].includes(method))return;
    if(pathname.startsWith('/api/auth/')||pathname.startsWith('/api/support/'))return;
    if(['/api/me/consent','/api/me/consent/withdraw','/api/me/active-role','/api/me/delete-account','/api/me/export','/api/me/sessions/revoke-others','/api/me/sessions/revoke-all','/api/me/push-devices/unregister','/api/me/notifications/read-all','/api/me/notification-preferences'].includes(pathname))return;
    if(/^\/api\/me\/notifications\/[^/]+\/read$/.test(pathname))return;
    if(/^\/api\/orders\/[^/]+\/(cancel|dispute|complaint)$/.test(pathname))return;
    const consent=await this.consentState(user);
    if(!consent.needsConsent)return;
    const error=httpError(403,'في تحديث للبنود محتاج موافقتك. افتح حسابك وراجع النسخة الحالية ووافق قبل متابعة استخدام الخدمة.','legal_consent_required');
    error.consent=consent;
    throw error;
  }
  complaintView(c){if(!c)return null;const terminal=['proven','rejected','resolved'].includes(c.status);const due=c.sla_due_at||new Date(new Date(c.created_at).getTime()+COMPLAINT_SLA_HOURS*3600000).toISOString();const ms=new Date(due)-Date.now();return{...c,slaDueAt:due,firstResponseAt:c.first_response_at||null,slaState:terminal?'closed':ms<0?'overdue':ms<=86400000?'due_soon':'on_time'};}
  supportUserView(u){return u?{id:u.id,name:u.name,role:baseRole(u),status:u.status,verificationStatus:u.verification_status}:null;}
  async actorUserView(actor, row, { list = false } = {}) {
    if (!row) return null;
    const canRank = Boolean(actor && (actor.id === row.id || await this.hasCap('rank.view', actor)));
    if (actor && ((!list && actor.id === row.id) || await this.hasCap('users.view', actor))) {
      const view = await this.publicUser(row);
      if (!canRank) { view.activityRank = null; view.rankingScore = null; view.rankingEligible = false; }
      return list && actor.id !== row.id ? maskListUserView(view) : view;
    }
    const view = { ...this.supportUserView(row), activeRole: row.active_role || baseRole(row),
      grantedRoles: switchableRoles(row), banUntil: row.ban_until || null, activityRank: null };
    if (canRank) view.activityRank = (await this.publicUser(row)).activityRank;
    return view;
  }
// Captain debt (احمد fee law 2027-01-02, Node parity): derived from
  // completed orders that entered the debt system (debt_applied_at set
  // at completion; legacy orders never retroactive) minus settlements,
  // so fee reductions lower the debt and nothing double-counts.
  async captainDebtTotals(captainId) {
    const [accrued, settled] = await Promise.all([
      this.db.one(`SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0) total,
          COALESCE(SUM(COALESCE(customer_fee,0)),0) customer_fees,
          COALESCE(SUM(COALESCE(platform_fee,0)),0) captain_fees
        FROM orders WHERE captain_id=? AND status='completed' AND debt_applied_at IS NOT NULL`, captainId),
      this.db.one(`SELECT COALESCE(SUM(amount),0) total, COUNT(*) c, MAX(created_at) last_at
        FROM ledger WHERE user_id=? AND type='captain_debt_settlement'`, captainId),
    ]);
    const accruedTotal = money(accrued?.total || 0);
    const settledTotal = money(settled?.total || 0);
    return { accrued: accruedTotal, captainFees: money(accrued?.captain_fees || 0),
      customerFees: money(accrued?.customer_fees || 0),
      settled: settledTotal, settlementsCount: Number(settled?.c || 0),
      lastSettlementAt: settled?.last_at || null,
      debt: money(Math.max(0, accruedTotal - settledTotal)) };
  }
  async captainDailyFreeView(captainId, at = new Date()) {
    const periods = cairoEarningsPeriods(at);
    const prior = Number((await this.db.one(`SELECT COUNT(*) c FROM orders
      WHERE captain_id=? AND status='completed' AND completed_at>=?`,
      captainId, periods.todayFrom))?.c || 0);
    return { ...captainDailyFreeFeeState(prior, this.env.CAPTAIN_DAILY_FREE_FEE_ORDERS), dateKey: cairoDateKey(at) };
  }
  async captainDebtView(captainId) {
    const [totals, dailyFree] = await Promise.all([
      this.captainDebtTotals(captainId), this.captainDailyFreeView(captainId)]);
    return { ...captainDebtState(totals.debt), dailyFree, accrued: totals.accrued,
      captainFees: totals.captainFees, customerFees: totals.customerFees,
      settled: totals.settled, settlementsCount: totals.settlementsCount,
      lastSettlementAt: totals.lastSettlementAt };
  }
  async syncCaptainDebt(captainId) {
    const view = await this.captainDebtView(captainId);
    await this.db.run('UPDATE users SET captain_debt_balance=?, captain_debt_updated_at=? WHERE id=?',
      view.debt, nowIso(), captainId);
    return view;
  }
  async assertCaptainDebtAllowsNewOrder(captainId) {
    const view = await this.captainDebtView(captainId);
    if (view.blocked) {
      const error = httpError(403, view.message, 'captain_debt_limit');
      error.captainDebt = view;
      throw error;
    }
    return view;
  }
  async customerCompletedOrders(customerId) {
    return Number((await this.db.one(
      "SELECT COUNT(*) c FROM orders WHERE customer_id=? AND status='completed'",
      customerId))?.c || 0);
  }
  supportOrderView(o){return o?{id:o.id,type:o.type,status:o.status,proposedFare:o.proposed_fare,finalFare:o.final_fare,platformFee:o.platform_fee,customerFee:o.customer_fee ?? null,customerFeeFreeApplied:Boolean(o.customer_fee_free_applied),createdAt:o.created_at,updatedAt:o.updated_at}:null;}
  // Safe-batch periodic purge (Node parity): each DELETE is bounded, but a
  // run keeps draining full batches (high safety cap; the minute cron
  // continues) so expired rows cannot accumulate behind a one-batch limit.
  // Search entries live one hour; reverse entries 30 days. Every pre-v2
  // search/reverse key is legacy (shared and/or raw query/coordinates) and
  // is purged at any age.
  // Event/expiry-driven privacy retention only (Node parity). No invented
  // day-count deletion for orders, ledger, audit, complaints,
  // notifications, or rejected documents; those periods remain a
  // legal/owner decision. Removes only purpose-ended data and strips
  // legacy image/metadata PII in bounded cursor scans.
  async cleanupPrivacyRetention(now = nowIso()) {
    const counts = {
      expiredDocuments: 0, destroyedDocumentImages: 0, deletedPushDevices: 0,
      scrubbedPhoneChallenges: 0, scrubbedDeliveryCodes: 0,
      scrubbedProviderMessageIds: 0, sanitizedDocumentImages: 0,
      sanitizedInvoiceImages: 0, sanitizedLedgerMetadata: 0,
      sanitizedAuditMetadata: 0,
    };
    counts.expiredDocuments = await this.expireCaptainDocuments();
    counts.destroyedDocumentImages = await this.destroyCaptainDocumentImages();
    for (let batch = 0; batch < 20; batch += 1) {
      const disabled = await this.db.all(
        "SELECT id,user_id FROM push_devices WHERE status='disabled' ORDER BY id LIMIT 500");
      for (const device of disabled) {
        const results = await this.db.batch(
          pushDeviceDeletionStatements(device.id, device.user_id, 'device_unregistered'));
        counts.deletedPushDevices += changesOf(results?.[2]);
      }
      if (disabled.length < 500) break;
    }
    const boundedUpdate = async (sql, ...params) => {
      let total = 0;
      for (let batch = 0; batch < 20; batch += 1) {
        const changed = changesOf(await this.db.run(sql, ...params));
        total += changed;
        if (changed < 500) break;
      }
      return total;
    };
    counts.scrubbedPhoneChallenges = await boundedUpdate(
      `UPDATE phone_verification_challenges
       SET status=CASE WHEN status IN ('pending','pending_provider') AND expires_at<=? THEN 'expired' ELSE status END,
           code_hash='', provider_message_id=NULL, updated_at=?
       WHERE rowid IN (SELECT rowid FROM phone_verification_challenges
         WHERE (status IN ('verified','failed','expired')
           OR (status IN ('pending','pending_provider') AND expires_at<=?))
           AND (code_hash<>'' OR provider_message_id IS NOT NULL)
         ORDER BY rowid LIMIT 500)`, now, now, now);
    counts.scrubbedDeliveryCodes = await boundedUpdate(
      `UPDATE delivery_confirmation_codes
       SET code_hash='', code_salt='', code_ciphertext='', updated_at=?
       WHERE rowid IN (SELECT rowid FROM delivery_confirmation_codes
         WHERE status IN ('consumed','expired','superseded')
           AND (code_hash<>'' OR code_salt<>'' OR code_ciphertext<>'')
         ORDER BY rowid LIMIT 500)`, now);
    counts.scrubbedProviderMessageIds = await boundedUpdate(
      `UPDATE notification_deliveries SET provider_message_id=NULL, updated_at=?
       WHERE rowid IN (SELECT rowid FROM notification_deliveries
         WHERE status IN ('sent','failed','cancelled','invalid_token')
           AND provider_message_id IS NOT NULL
         ORDER BY rowid LIMIT 500)`, now);
    const cursorFor = async (key) => {
      const row = await this.db.one('SELECT value FROM system_settings WHERE key=?', key);
      try { return String(JSON.parse(row?.value || '""') || ''); } catch { return ''; }
    };
    const saveCursor = (key, value) => this.db.run(
      'INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
      key, JSON.stringify(value), now);
    const sanitizeStoredImage = (dataUrl) => {
      const match = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) return null;
      let bytes;
      try { bytes = Uint8Array.from(atob(match[2]), (ch) => ch.charCodeAt(0)); } catch { return null; }
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      if (btoa(binary) !== match[2]) return null;
      const clean = sanitizeRasterImageBytes(bytes, match[1]);
      if (!clean) return null;
      let cleanBinary = '';
      for (let i = 0; i < clean.length; i += 0x8000) {
        cleanBinary += String.fromCharCode(...clean.subarray(i, i + 0x8000));
      }
      return { bytes: clean, mimeType: match[1],
        dataUrl: `data:${match[1]};base64,${btoa(cleanBinary)}` };
    };
    const docCursorKey = 'privacy:document-image-cursor';
    const docs = await this.db.all(`SELECT id,document_type,mime_type,data_url FROM captain_documents
      WHERE data_url<>'' AND id>? ORDER BY id LIMIT 20`, await cursorFor(docCursorKey));
    for (const doc of docs) {
      const clean = sanitizeStoredImage(doc.data_url);
      if (!clean) continue;
      const extension = clean.mimeType === 'image/jpeg' ? 'jpg' : clean.mimeType.split('/')[1];
      const changed = await this.db.run(`UPDATE captain_documents
        SET data_url=?, file_name=?, mime_type=?, size_bytes=?, sha256=?, updated_at=?
        WHERE id=? AND data_url=?`,
        clean.dataUrl, `${doc.document_type}.${extension}`, clean.mimeType,
        clean.bytes.length, bytesToHex(await crypto.subtle.digest('SHA-256', clean.bytes)),
        now, doc.id, doc.data_url);
      if (changesOf(changed) && clean.dataUrl !== doc.data_url) counts.sanitizedDocumentImages += 1;
    }
    await saveCursor(docCursorKey, docs.length === 20 ? docs[docs.length - 1].id : '');
    const invoiceCursorKey = 'privacy:invoice-image-cursor';
    const invoices = await this.db.all(`SELECT id,invoice_data FROM orders
      WHERE invoice_data IS NOT NULL AND invoice_data<>'' AND id>? ORDER BY id LIMIT 20`,
      await cursorFor(invoiceCursorKey));
    for (const order of invoices) {
      const clean = sanitizeStoredImage(order.invoice_data);
      if (!clean || clean.dataUrl === order.invoice_data) continue;
      const changed = await this.db.run(
        'UPDATE orders SET invoice_data=?, updated_at=? WHERE id=? AND invoice_data=?',
        clean.dataUrl, now, order.id, order.invoice_data);
      counts.sanitizedInvoiceImages += changesOf(changed);
    }
    await saveCursor(invoiceCursorKey, invoices.length === 20 ? invoices[invoices.length - 1].id : '');
    const scrubMetadataTable = async (table, cursorKey, rewrite) => {
      const rows = await this.db.all(
        `SELECT id,metadata FROM ${table} WHERE id>? ORDER BY id LIMIT 500`,
        await cursorFor(cursorKey));
      let changedCount = 0;
      for (const row of rows) {
        let parsed = {};
        try { parsed = JSON.parse(row.metadata || '{}') || {}; } catch { parsed = {}; }
        const next = await rewrite(parsed);
        if (next === row.metadata) continue;
        const changed = await this.db.run(
          `UPDATE ${table} SET metadata=? WHERE id=? AND metadata IS ?`, next, row.id, row.metadata);
        changedCount += changesOf(changed);
      }
      await saveCursor(cursorKey, rows.length === 500 ? rows[rows.length - 1].id : '');
      return changedCount;
    };
    counts.sanitizedLedgerMetadata = await scrubMetadataTable(
      'ledger', 'privacy:ledger-metadata-cursor', (metadata) => ledgerMetadataJson(metadata));
    counts.sanitizedAuditMetadata = await scrubMetadataTable(
      'audit_log', 'privacy:audit-metadata-cursor',
      (metadata) => JSON.stringify(sanitizeMetadata(metadata)));
    return { ...counts, count: Object.values(counts).reduce((sum, value) => sum + value, 0) };
  }
  // C-19 (Node parity): HMAC-SHA256 v3 cache keys when a dedicated
  // CACHE_HMAC_SECRET (>=16 chars) is configured; legacy v2 otherwise.
  cacheHmacConfigured() {
    return String(this.env.CACHE_HMAC_SECRET || '').length >= 16;
  }
  async nominatimCacheFingerprint(value) {
    const key = await crypto.subtle.importKey('raw',
      new TextEncoder().encode(String(this.env.CACHE_HMAC_SECRET || '')),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', key,
      new TextEncoder().encode(`ingobia:nominatim-cache:v3:${value}`));
    return bytesToHex(new Uint8Array(signature));
  }
  async cleanupExpiredNominatimCache(force = false) {
    const now = Date.now();
    if (!force && now - nominatimCacheCleanupAt < NOMINATIM_CACHE_CLEANUP_MS) return 0;
    nominatimCacheCleanupAt = now;
    const searchCutoff = new Date(now - NOMINATIM_SEARCH_CACHE_MS).toISOString();
    const reverseCutoff = new Date(now - NOMINATIM_REVERSE_CACHE_MS).toISOString();
    const legacySearchKey = this.cacheHmacConfigured() ? "key NOT LIKE 'search:v3:%'" : "key NOT LIKE 'search:v2:%'";
    const legacyReverseKey = this.cacheHmacConfigured() ? "key NOT LIKE 'reverse:v3:%'" : "key NOT LIKE 'reverse:v2:%'";
    let deleted = 0;
    for (let batch = 0; batch < NOMINATIM_CACHE_CLEANUP_MAX_BATCHES; batch += 1) {
      const result = await this.db.run(`WITH expired AS (
             SELECT key FROM system_settings
             WHERE (key LIKE 'search:%'
                    AND (${legacySearchKey} OR updated_at IS NULL OR updated_at <= ?))
                OR (key LIKE 'reverse:%'
                    AND (${legacyReverseKey} OR updated_at IS NULL OR updated_at <= ?))
             ORDER BY updated_at LIMIT ${NOMINATIM_CACHE_CLEANUP_BATCH})
           DELETE FROM system_settings WHERE key IN (SELECT key FROM expired)`,
      searchCutoff, reverseCutoff);
      const changes = changesOf(result);
      deleted += changes;
      if (changes < NOMINATIM_CACHE_CLEANUP_BATCH) break;
    }
    return deleted;
  }
  async nominatimCacheGet(key, ttlMs = NOMINATIM_REVERSE_CACHE_MS) {
    await this.cleanupExpiredNominatimCache();
    const row = await this.db.one('SELECT value,updated_at FROM system_settings WHERE key=?', key);
    if (!row) return null;
    const updatedAt = Date.parse(row.updated_at || '');
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > ttlMs) {
      await this.db.run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
    try { return JSON.parse(row.value); } catch {
      await this.db.run('DELETE FROM system_settings WHERE key=?', key);
      return null;
    }
  }
  async nominatimCacheSet(key, payload) {
    await this.cleanupExpiredNominatimCache();
    await this.db.run('INSERT INTO system_settings VALUES(?,?,NULL,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', key, JSON.stringify(payload), nowIso());
  }
  // Reverse results are private to one account: opaque hashes of the user
  // and a fine 5-decimal cell (~1m), never the raw user id or coordinates.
  // A nearby point in a different 5-decimal cell misses instead of being
  // served the neighbouring point's address as its own; no anchor
  // coordinates are stored for a distance check.
  async reverseCacheKey(userId, lat, lng) {
    const cell = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    return this.cacheHmacConfigured()
      ? `reverse:v3:${await this.nominatimCacheFingerprint(userId)}:${await this.nominatimCacheFingerprint(cell)}`
      : `reverse:v2:${await sha256Hex(userId)}:${await sha256Hex(cell)}`;
  }
  // Search results are likewise private to one account. The key carries only
  // opaque hashes: the user, and a fingerprint of the normalized query plus
  // the 2-decimal bias cell — never the raw search text or coordinates.
  async searchCacheKey(userId, query, bias) {
    const normalized = String(query || '').normalize('NFKC').trim()
      .replace(/\s+/g, ' ').toLocaleLowerCase('ar-EG')
      .replace(/[\u0640\u064B-\u065F\u0670]/g, '');
    const biasCell = bias.lat === null ? 'eg' : `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}`;
    return this.cacheHmacConfigured()
      ? `search:v3:${await this.nominatimCacheFingerprint(userId)}:${await this.nominatimCacheFingerprint(`${normalized}\0${biasCell}`)}`
      : `search:v2:${await sha256Hex(userId)}:${await sha256Hex(`${normalized}\0${biasCell}`)}`;
  }
  // Cached search places carry no distance (the cache cell is 2 decimals,
  // the bias is exact): recompute from this request's bias on every reply.
  withSearchDistances(payload, bias) {
    const places = Array.isArray(payload?.places) ? payload.places : [];
    return { ...payload, places: places.map((place) => ({
      ...place,
      distanceKm: bias.lat === null ? null : haversineKm(bias.lat, bias.lng, place.lat, place.lng),
      distanceKind: bias.lat === null ? null : 'straight_line_estimate',
    })) };
  }
  async claimNominatimGate() {
    const now = Date.now();
    await this.db.run("INSERT OR IGNORE INTO system_settings(key,value,updated_by,updated_at) SELECT 'nominatim:gate',value,NULL,updated_at FROM system_settings WHERE key='nominatim:last_call'");
    const claimed = await this.db.one(`INSERT INTO system_settings(key,value,updated_by,updated_at) VALUES('nominatim:gate',?,NULL,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      WHERE CAST(system_settings.value AS INTEGER) <= ? RETURNING value`, JSON.stringify(now), nowIso(), now - 1100);
    return Boolean(claimed);
  }
  supportComplaintView(c){const v=this.complaintView(c);return v?{id:v.id,orderId:v.order_id,reporterId:v.reporter_id,againstId:v.against_id,category:v.category,details:v.details,status:v.status,assignedTo:v.assigned_to||null,slaDueAt:v.slaDueAt,firstResponseAt:v.firstResponseAt,slaState:v.slaState,createdAt:v.created_at,updatedAt:v.updated_at}:null;}
  captainDocumentUploadsEnabled(){return this.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED==='1'||this.env.CAPTAIN_DOCUMENT_UPLOADS_ENABLED===true;}
  captainDocumentImageDimensions(bytes,mimeType){
    const u16be=(o)=>(bytes[o]<<8)|bytes[o+1];
    const u32be=(o)=>((bytes[o]<<24)>>>0)+(bytes[o+1]<<16)+(bytes[o+2]<<8)+bytes[o+3];
    const u24le=(o)=>bytes[o]|(bytes[o+1]<<8)|(bytes[o+2]<<16);
    const u16le=(o)=>bytes[o]|(bytes[o+1]<<8);
    const text=(a,b)=>String.fromCharCode(...bytes.subarray(a,b));
    if(mimeType==='image/png'){
      if(bytes.length<45||u32be(8)!==13||text(12,16)!=='IHDR'||![0,0,0,0,73,69,78,68,174,66,96,130].every((v,i)=>bytes[bytes.length-12+i]===v))return null;
      return{width:u32be(16),height:u32be(20)};
    }
    if(mimeType==='image/jpeg'){
      if(bytes.length<4||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
      let offset=2;
      while(offset+9<bytes.length){
        if(bytes[offset]!==255)return null;
        let marker=bytes[offset+1];
        while(marker===255&&offset+2<bytes.length){offset+=1;marker=bytes[offset+1];}
        if(marker===216||marker===1||(marker>=208&&marker<=215)){offset+=2;continue;}
        if(offset+4>bytes.length)return null;
        const length=u16be(offset+2);
        if(length<2||offset+2+length>bytes.length)return null;
        if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
          if(length<7)return null;
          return{width:u16be(offset+7),height:u16be(offset+5)};
        }
        if(marker===218)return null;
        offset+=2+length;
      }
      return null;
    }
    if(mimeType==='image/webp'){
      if(bytes.length<21)return null;
      const riffSize=bytes[4]|(bytes[5]<<8)|(bytes[6]<<16)|(bytes[7]<<24);
      if(riffSize+8!==bytes.length)return null;
      const chunk=text(12,16);
      if(chunk==='VP8X'&&bytes.length>=30)return{width:u24le(24)+1,height:u24le(27)+1};
      if(chunk==='VP8L'&&bytes.length>=25&&bytes[20]===47){
        const bits=bytes[21]|(bytes[22]<<8)|(bytes[23]<<16)|(bytes[24]<<24);
        return{width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};
      }
      if(chunk==='VP8 '&&bytes.length>=30&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42){
        return{width:u16le(26)&0x3fff,height:u16le(28)&0x3fff};
      }
      return null;
    }
    return null;
  }
  // One raster-image content validator for captain documents AND purchase
  // invoices (Node parity): strict canonical base64, magic bytes matching
  // the declared type, parseable structure/dimensions, no trailing
  // payload. HTML/SVG renamed to .png and polyglots fail, never stored.
  validateRasterImageDataUrl(dataUrl,{minWidth=1,minHeight=1,label='الصورة'}={}){
    const m=String(dataUrl||'').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if(!m||m[2].length%4!==0)throw httpError(422,`${label} غير صالحة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`,'invalid_image');
    let bytes;
    try{bytes=Uint8Array.from(atob(m[2]),ch=>ch.charCodeAt(0));}catch{throw httpError(422,`${label} غير صالحة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`,'invalid_image');}
    let canonical='';
    for(let i=0;i<bytes.length;i+=0x8000)canonical+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
    if(!bytes.length||btoa(canonical)!==m[2])throw httpError(422,`${label} غير صالحة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`,'invalid_image');
    if(bytes.length>2000000)throw httpError(413,`${label} أكبر من 2 ميجا. اختار صورة أصغر.`,'image_too_large');
    const ok=(m[1]==='image/jpeg'&&bytes[0]===255&&bytes[1]===216)||(m[1]==='image/png'&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))||(m[1]==='image/webp'&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP');
    if(!ok)throw httpError(422,`محتوى ${label} لا يطابق نوعها؛ ارفع صورة JPG أو PNG أو WebP حقيقية`,'invalid_image');
    const dimensions=this.captainDocumentImageDimensions(bytes,m[1]);
    if(!dimensions||dimensions.width<minWidth||dimensions.height<minHeight||dimensions.width>8000||dimensions.height>8000||dimensions.width*dimensions.height>20000000){
      throw httpError(422,`${label} غير صالحة أو أبعادها صغيرة؛ ارفع صورة واضحة لا تقل عن ${minWidth}×${minHeight}`,'invalid_image');
    }
    const sanitized=sanitizeRasterImageBytes(bytes,m[1]);
    if(!sanitized)throw httpError(422,`${label} غير صالحة أو بنيتها غير مكتملة؛ ارفع صورة JPG أو PNG أو WebP حقيقية`,'invalid_image');
    let binary='';
    for(let i=0;i<sanitized.length;i+=0x8000)binary+=String.fromCharCode(...sanitized.subarray(i,i+0x8000));
    return{bytes:sanitized,mimeType:m[1],width:dimensions.width,height:dimensions.height,dataUrl:`data:${m[1]};base64,${btoa(binary)}`};
  }
  async validateCaptainDocument(body){
    const type=String(body.documentType||'');
    if(!CAPTAIN_ALL_DOCUMENT_TYPES.includes(type))throw httpError(422,'نوع المستند غير صحيح','captain_document_type_invalid');
    const dataUrl=String(body.dataUrl||'');
    let image;
    try{image=this.validateRasterImageDataUrl(dataUrl,{minWidth:300,minHeight:200,label:'صورة المستند'});}
    catch(error){
      if(error.status===413)error.code='captain_document_too_large';
      else if(!/^data:image\/(?:jpeg|png|webp);base64,/.test(dataUrl))error.code='captain_document_file_type_invalid';
      else error.code='invalid_document_image';
      throw error;
    }
    const extension=image.mimeType==='image/jpeg'?'jpg':image.mimeType.split('/')[1];
    return{type,dataUrl:image.dataUrl,mimeType:image.mimeType,sizeBytes:image.bytes.length,width:image.width,height:image.height,fileName:`${type}.${extension}`,sha256:bytesToHex(await crypto.subtle.digest('SHA-256',image.bytes))};
  }
  captainDocumentDuplicateError(existing,type){
    let message;
    if(existing.document_type!==type)message='الصورة دي مرفوعة بالفعل لمستند تاني؛ كل مستند لازم له صورته الخاصة.';
    else if(existing.status==='rejected')message=`المستند ده مرفوع بالفعل واترفض${existing.review_note?`: ${existing.review_note}`:''}. اختار صورة مختلفة أوضح.`;
    else if(existing.status==='approved')message='المستند ده مرفوع بالفعل ومقبول؛ ما اترفعش تاني واعتمادك زي ما هو.';
    else if(existing.status==='pending')message='المستند ده مرفوع بالفعل وقيد المراجعة؛ ما اترفعش تاني.';
    else message='المستند ده مرفوع بالفعل؛ ما اترفعش تاني.';
    const e=httpError(409,message,'captain_document_duplicate');
    e.documentStatus=existing.status;e.documentType=existing.document_type;return e;
  }
  captainDocumentView(d){return d?{id:d.id,captainId:d.captain_id,documentType:d.document_type,fileName:d.file_name,mimeType:d.mime_type,sizeBytes:d.size_bytes,sha256:d.sha256,status:d.status,reviewNote:d.review_note,reviewedBy:d.reviewed_by,reviewedAt:d.reviewed_at,expiresAt:d.expires_at||null,supersededAt:d.superseded_at||null,imageWidth:d.image_width||null,imageHeight:d.image_height||null,imageDestroyedAt:d.image_destroyed_at||null,imageDestroyedReason:d.image_destroyed_reason||null,uploadedBy:d.uploaded_by||null,submissionSource:d.submission_source||'captain',duplicateAcrossAccounts:Boolean(d.duplicate_across_accounts),createdAt:d.created_at,updatedAt:d.updated_at}:null;}
  requiredCaptainDocuments(vehicleType){
    const vehicle=this.normalizeCaptainVehicle(vehicleType);
    const byVehicle={taxi:CAPTAIN_DOCUMENT_TYPES,private_car:CAPTAIN_DOCUMENT_TYPES,microbus:CAPTAIN_DOCUMENT_TYPES,motorcycle:CAPTAIN_DOCUMENT_TYPES};
    return [...(byVehicle[vehicle]||CAPTAIN_DOCUMENT_TYPES)];
  }
  // Legacy national_id counts as the required front (Node parity).
  isRequiredCaptainDocumentType(vehicleType,type){
    const canonical=CAPTAIN_LEGACY_DOCUMENT_ALIASES[type]||type;
    return this.requiredCaptainDocuments(vehicleType).includes(canonical);
  }
  // Event-driven image destruction (Node parity, no invented day-count
  // retention): superseded/expired images are destroyed when the
  // transition is observed; metadata + audit record without image
  // content remain. Idempotent for already-destroyed rows.
  async destroyCaptainDocumentImages(captainId=null){
    const rows=captainId
      ?await this.db.all("SELECT id,captain_id,document_type,status,size_bytes FROM captain_documents WHERE captain_id=? AND status IN ('superseded','expired') AND data_url<>''",captainId)
      :await this.db.all("SELECT id,captain_id,document_type,status,size_bytes FROM captain_documents WHERE status IN ('superseded','expired') AND data_url<>''");
    let destroyed=0;
    for(const doc of rows){
      const stamp=nowIso();
      const changed=await this.db.run(`UPDATE captain_documents SET data_url='',file_name=NULL,sha256='',size_bytes=0,
        image_destroyed_at=?,image_destroyed_reason=?,updated_at=?
        WHERE id=? AND status IN ('superseded','expired') AND data_url<>''`,stamp,doc.status,stamp,doc.id);
      if(!changesOf(changed))continue;
      destroyed+=1;
      await this.audit(null,'captain_document',doc.id,'image_destroyed',
        {captainId:doc.captain_id,documentType:doc.document_type,previousStatus:doc.status,reason:doc.status,sizeBytes:doc.size_bytes});
    }
    return destroyed;
  }
  async expireCaptainDocuments(captainId=null){
    const now=nowIso();
    const rows=captainId
      ?await this.db.all("SELECT * FROM captain_documents WHERE captain_id=? AND status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?",captainId,now)
      :await this.db.all("SELECT * FROM captain_documents WHERE status IN ('pending','approved') AND expires_at IS NOT NULL AND expires_at<=?",now);
    for(const doc of rows){
      const changed=await this.db.run("UPDATE captain_documents SET status='expired',updated_at=? WHERE id=? AND status IN ('pending','approved')",now,doc.id);
      if(!changesOf(changed))continue;
      await this.audit(null,'captain_document',doc.id,'expired',{captainId:doc.captain_id,documentType:doc.document_type,expiresAt:doc.expires_at});
      const captain=await this.db.one('SELECT verification_status,vehicle_type FROM users WHERE id=?',doc.captain_id);
      const requiredDocument=captain&&this.isRequiredCaptainDocumentType(captain.vehicle_type,doc.document_type);
      if(requiredDocument&&captain?.verification_status==='verified'){
        await this.db.run("UPDATE users SET verification_status='pending',verification_note=?,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND verification_status='verified'",'انتهت صلاحية مستند تحقق مطلوب؛ ارفع نسخة حديثة للمراجعة',doc.captain_id);
        await this.invalidatePendingCaptainOffers(doc.captain_id);
      }
      await this.notify(doc.captain_id,'انتهت صلاحية مستند التحقق',requiredDocument?'ارفع نسخة حديثة من المستند المنتهي حتى تكتمل مراجعة حسابك.':'انتهت صلاحية مستند اختياري؛ اعتماد حسابك لم يتغير، ويمكنك رفع نسخة حديثة وقت ما تحب.');
    }
    await this.destroyCaptainDocumentImages(captainId);
    return rows.length;
  }
  async captainDocumentState(captain){
    await this.expireCaptainDocuments(captain.id);
    const required=this.requiredCaptainDocuments(captain.vehicle_type);
    const rows=await this.db.all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',captain.id);
    const current={};
    for(const row of rows)if(row.status!=='superseded'&&!current[row.document_type])current[row.document_type]=row;
    // Legacy national_id counts as the front only while no explicit front
    // row exists; an explicit front takes over (Node parity).
    const effective={...current};
    for(const[legacy,canonical]of Object.entries(CAPTAIN_LEGACY_DOCUMENT_ALIASES)){
      if(!effective[canonical]&&current[legacy])effective[canonical]=current[legacy];
    }
    const missing=required.filter(type=>effective[type]?.status!=='approved');
    const optional=[...CAPTAIN_OPTIONAL_DOCUMENT_TYPES];
    return{required,optional,current,missing,complete:missing.length===0,statuses:Object.fromEntries(required.map(type=>[type,effective[type]?.status||'missing'])),optionalStatuses:Object.fromEntries(optional.map(type=>[type,current[type]?.status||'missing']))};
  }
  async assertCaptainDocumentsApproved(captain){
    const state=await this.captainDocumentState(captain);
    if(!state.complete){
      const e=httpError(409,'لا يمكن اعتماد الكابتن قبل قبول كل مستندات التحقق المطلوبة وعدم انتهاء صلاحيتها');
      e.code='captain_documents_incomplete';e.missingDocuments=state.missing;e.documentStatuses=state.statuses;
      throw e;
    }
    return state;
  }
  // Atomic guard for the verify UPDATE itself (Node parity): every
  // required document's CURRENT row (latest non-superseded; legacy
  // national_id only while no explicit front exists) must be approved
  // and unexpired at the instant of the update, so a replacement
  // landing between the pre-check awaits and the update can never
  // produce verified-with-pending.
  captainDocumentsApprovedCondition(captain,now){
    const params=[];
    const currentApproved=(type,tag)=>{
      params.push(type,now);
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
    const parts=this.requiredCaptainDocuments(captain.vehicle_type).map((type,i)=>{
      const legacy=Object.keys(CAPTAIN_LEGACY_DOCUMENT_ALIASES)
        .find(key=>CAPTAIN_LEGACY_DOCUMENT_ALIASES[key]===type);
      if(!legacy)return currentApproved(type,`d${i}`);
      const explicit=currentApproved(type,`d${i}`);
      params.push(type);
      const noExplicit=`NOT EXISTS (SELECT 1 FROM captain_documents x${i}
        WHERE x${i}.captain_id=users.id AND x${i}.document_type=?
          AND x${i}.status<>'superseded')`;
      return `(${explicit} OR (${noExplicit} AND ${currentApproved(legacy,`l${i}`)}))`;
    });
    return{sql:parts.join(' AND '),params};
  }
  // Activity-rank history (Node parity): recorded when the level CHANGES
  // after a completed order; tracking starts at deployment (migration
  // 0043), first completion afterwards records the then-current level as
  // baseline, nothing backfilled. One atomic insert gated on the latest
  // recorded level; order_id UNIQUE stops retry double-recording.
  async recordCaptainRankHistory(captainId, orderId) {
    const rank = activityRank(await this.userStats(captainId, 'captain'), 'captain');
    await this.db.run(`INSERT OR IGNORE INTO rank_history(id,captain_id,order_id,level,level_index,weighted_orders,created_at)
      SELECT ?,?,?,?, ?,?,?
      WHERE COALESCE((SELECT level_index FROM rank_history WHERE captain_id=?
        ORDER BY created_at DESC,id DESC LIMIT 1), -1) <> ?`,
      newId('rank'), captainId, orderId, rank.level, rank.levelIndex, rank.weightedOrders, nowIso(),
      captainId, rank.levelIndex);
  }
  // Public captain profile allowlist (Node parity): first name only;
  // photo only when visibility='public' AND profile_photo approved and
  // unexpired; revealed ratings only, no rater identity; average hidden
  // below RATING_DISPLAY_MIN_COUNT; Cairo monthly (calendar month) and
  // weekly (last 7 Cairo days) completed counts.
  async publicCaptainProfile(captain) {
    const stats = await this.userStats(captain.id, 'captain', captain);
    const rank = activityRank(stats, 'captain');
    const periods = cairoEarningsPeriods();
    const moment = 'COALESCE(completed_at, updated_at)';
    const counts = await this.db.one(`SELECT COUNT(*) total,
        COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) monthly,
        COALESCE(SUM(CASE WHEN ${moment}>=? THEN 1 ELSE 0 END),0) weekly
      FROM orders WHERE captain_id=? AND status='completed'`,
      periods.monthFrom, periods.last7DaysFrom, captain.id);
    const photo = captain.profile_photo_visibility === 'public'
      ? await this.db.one(`SELECT data_url FROM captain_documents
          WHERE captain_id=? AND document_type='profile_photo' AND status='approved'
            AND data_url<>'' AND (expires_at IS NULL OR expires_at>?)
          ORDER BY created_at DESC,id DESC LIMIT 1`, captain.id, nowIso())
      : null;
    const visibleRating = `FROM ratings r JOIN orders o ON o.id=r.order_id
      WHERE r.ratee_id=? AND o.captain_id=r.ratee_id AND o.status='completed'
        AND ((SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
          OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))`;
    const ratingAgg = await this.db.one(`SELECT COUNT(*) c, AVG(r.stars) avg ${visibleRating}`, captain.id, nowIso());
    const ratings = (await this.db.all(`SELECT r.stars, r.tags, r.comment, r.created_at ${visibleRating}
      ORDER BY r.created_at DESC, r.id DESC LIMIT 20`, captain.id, nowIso()))
      .map((row) => {
        let tags = [];
        try { tags = JSON.parse(row.tags || '[]'); } catch { tags = []; }
        return { stars: row.stars,
          tags: (Array.isArray(tags) ? tags : []).filter((tag) => RATING_ALLOWED_TAGS.includes(tag)),
          comment: row.comment || null, createdAt: row.created_at };
      });
    const history = await this.db.one(`SELECT MAX(level_index) max_level,
        (SELECT COUNT(*) FROM rank_history h2 WHERE h2.captain_id=rank_history.captain_id
          AND h2.level_index=(SELECT MAX(level_index) FROM rank_history h3 WHERE h3.captain_id=rank_history.captain_id)) reached
      FROM rank_history WHERE captain_id=?`, captain.id);
    const highestLevel = history?.max_level === null || history?.max_level === undefined
      ? null : ACTIVITY_RANK_LEVELS.captain[history.max_level] || null;
    return {
      id: captain.id,
      firstName: publicOfferCaptainName(captain.name),
      profilePhotoDataUrl: photo?.data_url || null,
      avatar3dId: captain.avatar3d_id || null,
      activityRank: { level: rank.level, label: rank.label, levelIndex: rank.levelIndex,
        completedOrders: rank.completedOrders, progressPercent: rank.progressPercent,
        nextLevel: rank.nextLevel, ordersToNextLevel: rank.ordersToNextLevel },
      completedOrders: { total: counts.total || 0, monthly: counts.monthly || 0, weekly: counts.weekly || 0 },
      rating: { averageRating: (ratingAgg.c || 0) >= RATING_DISPLAY_MIN_COUNT
          ? Math.round(Number(ratingAgg.avg || 0) * 100) / 100 : null,
        ratingsCount: ratingAgg.c || 0 },
      ratings,
      highestActivityRank: highestLevel ? { level: highestLevel.key, label: highestLevel.label,
        levelIndex: history.max_level, reachedCount: history.reached || 0 } : null,
      timezone: 'Africa/Cairo',
    };
  }
  async publicUser(user, options = {}) {
    if (!user) return null;
    const accountBaseRole = baseRole(user);
    const activeRole = effectiveRole(user);
    const granted = switchableRoles(user);
    const statsRole = options.roleOverride || (['customer','captain'].includes(activeRole) ? activeRole : (['customer','captain'].includes(accountBaseRole) ? accountBaseRole : 'customer'));
    const [stats, authIdentity, consent, capabilities, feeExemptOrders, captainDebt, customerCompleted] = await Promise.all([
      this.userStats(user.id, statsRole, user),
      this.db.one('SELECT provider FROM auth_identities WHERE user_id=?', user.id),
      this.consentState({ ...user, role: activeRole }),
      this.capabilitiesFor({ ...user, role: activeRole }),
      this.feeExemptOrdersTotal(user),
      granted.includes('captain') ? this.captainDebtView(user.id) : null,
      this.customerCompletedOrders(user.id),
    ]);
    const trust = this.trustForUser({ ...user, role: statsRole }, stats, options.trustAudience || 'private');
    return {
      id: user.id, role: options.roleOverride || activeRole, baseRole: accountBaseRole, activeRole,
      multiRoleEnabled: granted.length > 1, grantedRoles: granted, grantedRoleExpiries: activeRoleGrantExpiries(user, granted), name: user.name,
      phone: String(user.phone || '').startsWith('google:') ? '' : user.phone,
      phoneMasked: maskPhone(user.phone),
      accountSections: accountSectionsForRole(options.roleOverride || activeRole),
      needsPhone: String(user.phone || '').startsWith('google:'),
      phoneVerified: Boolean(user.phone_verified_at),
      phoneVerificationStatus: user.phone_verification_status || 'unverified',
      phoneVerifiedAt: user.phone_verified_at || null,
      authProvider: authIdentity?.provider || 'password',
      email: user.email,
      status: user.status, verificationStatus: user.verification_status, verificationNote: user.verification_note || null, verificationDocumentReference: user.verification_document_reference || null, verificationReviewedAt: user.verification_reviewed_at || null,
      vehicleType: user.vehicle_type, vehiclePlate: user.vehicle_plate,
      gender: user.gender || null, needsGender: !this.validGender(user.gender),
      orderSuspension: this.orderSuspension(user),
      referralCode: user.referral_code, feeExemptOrders, fareCreditBalance: user.fare_credit_balance || 0, captainDebt,
      customerFreeFeeOrdersRemaining: Math.max(0, CUSTOMER_FREE_FEE_ORDERS - customerCompleted), consent, captainDocumentUploadsEnabled: this.captainDocumentUploadsEnabled(),
      createdAt: user.created_at, stats: options.trustAudience === 'counterparty' ? publicTrustStats(stats) : stats, trust, activityRank: activityRank(stats, statsRole),
      rankingScore: statsRole === 'captain' ? captainScore(stats) : trust.score,
      rankingEligible: statsRole === 'captain' && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= RANKING_MIN_COMPLETED,
      notificationPreferences: normalizeNotificationPreferences(user.notification_preferences),
      profilePhotoVisibility: PROFILE_PHOTO_VISIBILITIES.includes(user.profile_photo_visibility) ? user.profile_photo_visibility : 'hidden',
      avatar3dId: user.avatar3d_id || null,
      capabilities, banUntil: user.ban_until || null, banReason: user.ban_reason || null, closedAt: user.closed_at || null, forceProfileCompletion: Boolean(user.force_profile_completion),
    };
  }

  couponView(c) { return c ? { id:c.id, code:c.code, title:c.title, audience:c.audience, rewardType:c.reward_type, amount:c.amount, maxRedemptions:c.max_redemptions, perUserLimit:c.per_user_limit, startsAt:c.starts_at, expiresAt:c.expires_at, active:Boolean(c.active), redemptionCount:c.redemption_count, createdBy:c.created_by, createdAt:c.created_at, updatedAt:c.updated_at } : null; }
  couponInput(body, existing = {}) {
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
    // Node parity: fare credit is customer money; fee exemptions and
    // negotiation points are captain tools. "both" remains for
    // multi-role accounts, with redeem refusing the unusable mode.
    // Legacy mismatches can still be toggled off untouched.
    const rewardAudienceTouched = body.audience !== undefined || body.rewardType !== undefined || body.reward_type !== undefined;
    if ((!existing.id || rewardAudienceTouched)
      && ((rewardType === 'fare_credit' && audience === 'captain')
        || (rewardType !== 'fare_credit' && audience === 'customer'))) {
      throw httpError(422, 'اختر جمهورًا يقدر يستخدم المكافأة: رصيد الأجرة للعملاء، والإعفاء والنقاط للكباتن', 'coupon_reward_audience_mismatch');
    }
    if (!Number.isFinite(amount) || amount <= 0 || (rewardType === 'fare_credit' && money(amount) <= 0) || amount > (rewardType === 'fare_credit' ? FINANCIAL_SINGLE_ACTOR_CAP_EGP : 100) || (rewardType !== 'fare_credit' && !Number.isInteger(amount))) throw httpError(422, 'قيمة مكافأة الكوبون غير صحيحة');
    if (maxRedemptions !== null && maxRedemptions !== '' && (!Number.isInteger(strictNum(maxRedemptions)) || strictNum(maxRedemptions) < 1 || strictNum(maxRedemptions) > 100000)) throw httpError(422, 'الحد الأقصى للاستخدام غير صحيح');
    if (!Number.isInteger(perUserLimit) || perUserLimit < 1 || perUserLimit > 10) throw httpError(422, 'حد الاستخدام لكل حساب غير صحيح');
    if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) throw httpError(422, 'انتهاء الكوبون لازم يكون بعد بدايته');
    return { code, title, audience, rewardType, amount: rewardType === 'fare_credit' ? money(amount) : amount, maxRedemptions: maxRedemptions === '' || maxRedemptions === null ? null : strictNum(maxRedemptions), perUserLimit, startsAt: startsAt || null, expiresAt: expiresAt || null, active };
  }
  async myCoupons(userId) {
    const [u, rows] = await Promise.all([
      this.db.one('SELECT id, fare_credit_balance, fee_exempt_orders FROM users WHERE id=?', userId),
      this.db.all(`SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100`, userId),
    ]);
    return { fareCreditBalance: u?.fare_credit_balance || 0, feeExemptOrders: await this.feeExemptOrdersTotal(u),
      redemptions: rows.map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })) };
  }
  // Aggregate-only referral status for the code owner: counts by stage,
  // never the invited captain's name, phone, earnings or order count.
  async myReferralSummary(userId) {
    const [invitedRow, rows] = await Promise.all([
      this.db.one('SELECT COUNT(*) c FROM users WHERE referred_by=?', userId),
      this.db.all(`SELECT status, risk_review_status, COUNT(*) c FROM referral_rewards
        WHERE referrer_id=? GROUP BY status, risk_review_status`, userId),
    ]);
    const invited = invitedRow?.c || 0;
    let granted = 0, inReview = 0, rejected = 0;
    for (const r of rows) {
      if (r.status === 'granted') granted += r.c;
      else if (r.risk_review_status === 'pending_review') inReview += r.c;
      else if (r.risk_review_status === 'rejected') rejected += r.c;
    }
    return { invited, awaiting: Math.max(0, invited - granted - inReview - rejected),
      inReview, granted, rejected, exemptOrders: REFERRAL_EXEMPT_ORDERS };
  }
  // Node parity: fee-relief options the captain holds right now, without
  // grant ids/reasons. Counter/orders are consumable full exemptions;
  // time is full but not consumable; percent/fixed reduce without
  // consuming an exempt order.
  async feeReliefOptions(captainId, stamp = nowIso()) {
    const dailyFree = await this.captainDailyFreeView(captainId, new Date(stamp));
    const [captain, grants] = await Promise.all([
      this.db.one('SELECT fee_exempt_orders FROM users WHERE id=?', captainId),
      this.db.all(`SELECT * FROM fee_exemptions WHERE user_id=? AND status='active'
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0) ORDER BY created_at ASC, id ASC`,
        captainId, stamp, stamp),
    ]);
    const options = [];
    if (dailyFree.remainingToday > 0) {
      options.push({ source: 'daily_free', kind: 'daily_free', amount: null,
        ordersRemaining: dailyFree.remainingToday, expiresAt: null, consumable: false });
    }
    if (Number(captain?.fee_exempt_orders || 0) > 0) {
      options.push({ source: 'counter', kind: 'counter', amount: null,
        ordersRemaining: Number(captain.fee_exempt_orders), expiresAt: null, consumable: true });
    }
    for (const grant of grants) {
      options.push({ source: 'grant', kind: grant.kind, amount: grant.amount,
        ordersRemaining: grant.kind === 'orders' ? grant.orders_remaining : null,
        expiresAt: grant.expires_at || null, consumable: grant.kind === 'orders',
        createdAt: grant.created_at });
    }
    return options;
  }
  async pointState(captainId) {
    const at = new Date();
    const dateKey = cairoDateKey(at);
    const [usageRow, walletRow, feeReliefOptions, heldRow] = await Promise.all([
      this.db.one('SELECT * FROM negotiation_usage WHERE captain_id=? AND date_key=?', captainId, dateKey),
      this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', captainId),
      this.feeReliefOptions(captainId),
      this.db.one('SELECT COALESCE(SUM(held_points),0) total FROM point_purchases WHERE captain_id=? AND held_points>0', captainId),
    ]);
    const usage = usageRow || { free_used: 0, paid_used: 0 };
    const wallet = walletRow || { balance: 0 };
    const freeRemaining = Math.max(0, FREE_NEGOTIATIONS_PER_DAY - usage.free_used);
    return {
      dateKey, timezone: 'Africa/Cairo',
      freeTotal: FREE_NEGOTIATIONS_PER_DAY,
      freeUsed: usage.free_used,
      freeRemaining,
      freeResetsAt: cairoPeriodBuckets('daily', null, at, 1).buckets[0].to,
      paidUsedToday: usage.paid_used, paidBalance: wallet.balance, heldPoints: Number(heldRow?.total || 0),
      extraPointPrice: EXTRA_NEGOTIATION_PRICE,
      nextNegotiationCost: freeRemaining > 0
        ? { kind: 'free', points: 1, moneyNow: 0 }
        : wallet.balance > 0
          ? { kind: 'paid', points: 1, moneyNow: 0, pointPrice: EXTRA_NEGOTIATION_PRICE }
          : { kind: 'unavailable', points: 1, moneyNow: 0, pointPrice: EXTRA_NEGOTIATION_PRICE },
      feeRelief: { options: feeReliefOptions },
    };
  }

  async exportRows(sql, ...params) {
    // C-20 export cap (Node parity): per-collection and total ceilings,
    // fetching one row past the allowance to report truncation honestly.
    const pageSize = 1000; const rows = [];
    const state = this.exportCapState || null;
    const allowance = state
      ? Math.max(0, Math.min(EXPORT_MAX_ROWS_PER_COLLECTION, EXPORT_MAX_TOTAL_ROWS - state.totalRows))
      : Infinity;
    for (let offset = 0; ; offset += pageSize) {
      const want = Math.min(pageSize, allowance - rows.length + 1);
      if (want <= 0) { if (state) state.truncated = true; break; }
      const page = await this.db.all(`${sql} LIMIT ? OFFSET ?`, ...params, want, offset);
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
  async exportOrderView(order, user) {
    const view = await this.orderView(order, user);
    const party = (id, role) => id ? { role, isSelf: id === user.id } : null;
    return { ...view, invoiceData: null, customer: party(order.customer_id, 'customer'), captain: party(order.captain_id, 'captain'),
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
        attemptsRemaining: view.deliveryConfirmation.attemptsRemaining, locked: view.deliveryConfirmation.locked } : null };
  }
  async accountExport(user) {
    this.exportCapState = { truncated: false, totalRows: 0,
      maxRowsPerCollection: EXPORT_MAX_ROWS_PER_COLLECTION, maxTotalRows: EXPORT_MAX_TOTAL_ROWS };
    const orderRows = await this.exportRows('SELECT * FROM orders WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id);
    const collections = {
      consentRecords: await this.exportRows('SELECT document,version,source,accepted_at FROM consent_records WHERE user_id=? ORDER BY accepted_at,id', user.id),
      orders: await Promise.all(orderRows.map((o) => this.exportOrderView(o, user))),
      offers: await this.exportRows('SELECT id,order_id,kind,fare,status,created_at,updated_at FROM offers WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      complaints: (await this.exportRows('SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,sla_due_at,first_response_at,created_at,updated_at,resolved_at FROM complaints WHERE reporter_id=? OR against_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((c) => ({ id:c.id, orderId:c.order_id, direction:c.reporter_id===user.id?'reported_by_me':'against_me', category:c.category, details:c.details, status:c.status, resolutionNote:c.resolution_note, resolutionOutcome:c.resolution_outcome, slaDueAt:c.sla_due_at, firstResponseAt:c.first_response_at, createdAt:c.created_at, updatedAt:c.updated_at, resolvedAt:c.resolved_at })),
      ratings: (await this.exportRows(`SELECT r.id,r.order_id,r.rater_id,r.ratee_id,r.stars,r.tags,r.comment,r.created_at
        FROM ratings r JOIN orders o ON o.id=r.order_id
        WHERE (r.rater_id=? OR r.ratee_id=?) AND o.status='completed'
          AND (r.rater_id=?
            OR (SELECT COUNT(*) FROM ratings pair WHERE pair.order_id=r.order_id) >= 2
            OR datetime(COALESCE(o.completed_at,o.updated_at,o.created_at), '+7 days') <= datetime(?))
        ORDER BY r.created_at DESC,r.id DESC`, user.id, user.id, user.id, nowIso()))
        .map((r) => ({ id:r.id, orderId:r.order_id, direction:r.rater_id===user.id?'given_by_me':'received_by_me', stars:r.stars, tags:r.tags, comment:r.comment, createdAt:r.created_at })),
      trustIncidents: (await this.exportRows('SELECT id,user_id,order_id,complaint_id,type,severity,status,details,evidence_note,review_note,reviewed_at,probation_until,restriction,created_at,updated_at FROM trust_incidents WHERE user_id=? OR reporter_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((r) => ({ id:r.id, direction:r.user_id===user.id?'about_me':'reported_by_me', orderId:r.order_id, complaintId:r.complaint_id,
          type:r.type, severity:r.severity, status:r.status,
          details:r.user_id===user.id?r.details:null, evidenceNote:r.user_id===user.id?r.evidence_note:null,
          reviewNote:r.user_id===user.id?r.review_note:null, reviewedAt:r.reviewed_at,
          probationUntil:r.probation_until, restriction:r.restriction, createdAt:r.created_at, updatedAt:r.updated_at })),
      notifications: await this.exportRows('SELECT id,title,body,order_id,category,is_read,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      savedPassengers: await this.exportRows('SELECT id,name,relationship,gender,phone,created_at,updated_at FROM saved_passengers WHERE owner_id=? ORDER BY created_at,id', user.id),
      savedAddresses: await this.exportRows('SELECT id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC,updated_at DESC,id', user.id),
      ledger: (await this.exportRows('SELECT id,order_id,type,amount,reference,metadata,created_at FROM ledger WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id))
        .map((r) => ({ id:r.id, orderId:r.order_id, type:r.type, amount:r.amount,
          referenceCategory:String(r.reference || '').split(':')[0] || null,
          metadata:sanitizeMetadata((() => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } })(), { forExport:true }),
          createdAt:r.created_at })),
      couponRedemptions: (await this.exportRows('SELECT r.id,r.reward_type,r.amount,r.created_at,c.code,c.title FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? ORDER BY r.created_at DESC,r.id DESC', user.id))
        .map((r) => ({ id:r.id, code:r.code, title:r.title, rewardType:r.reward_type, amount:r.amount, createdAt:r.created_at })),
      captainDocuments: await this.exportRows('SELECT id,document_type,mime_type,size_bytes,status,review_note,reviewed_at,expires_at,superseded_at,image_width,image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at FROM captain_documents WHERE captain_id=? ORDER BY created_at,id', user.id),
      authIdentities: await this.exportRows('SELECT provider,email,created_at,updated_at FROM auth_identities WHERE user_id=? ORDER BY created_at,provider', user.id),
      sessions: await this.exportRows('SELECT created_at,expires_at FROM sessions WHERE user_id=? ORDER BY created_at DESC,expires_at DESC', user.id),
      pointPurchases: await this.exportRows('SELECT id,points,amount,currency,status,provider,provider_status,expires_at,confirmed_at,created_at,updated_at FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      negotiationUsage: await this.exportRows('SELECT date_key,free_used,paid_used FROM negotiation_usage WHERE captain_id=? ORDER BY date_key DESC', user.id),
      negotiationPointUses: await this.exportRows('SELECT id,offer_id,order_id,date_key,source,created_at FROM negotiation_point_uses WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      referralRewards: (await this.exportRows('SELECT id,referrer_id,referred_id,exempt_orders,status,created_at,granted_at FROM referral_rewards WHERE referrer_id=? OR referred_id=? ORDER BY created_at DESC,id DESC', user.id, user.id))
        .map((r) => ({ id:r.id, direction:r.referrer_id===user.id?'referrer':'referred', exemptOrders:r.exempt_orders, status:r.status, createdAt:r.created_at })),
      safetyViolations: await this.exportRows('SELECT id,order_id,type,reason,suspended_until,created_at FROM safety_violations WHERE captain_id=? ORDER BY created_at DESC,id DESC', user.id),
      fraudFlags: await this.exportRows('SELECT id,order_id,reason,severity,status,created_at FROM fraud_flags WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      deliveryConfirmationCodes: await this.exportRows('SELECT id,order_id,status,attempts,max_attempts,expires_at,consumed_at,locked_at,created_at,updated_at FROM delivery_confirmation_codes WHERE customer_id=? OR captain_id=? ORDER BY created_at DESC,id DESC', user.id, user.id),
      pushDevices: await this.exportRows('SELECT id,provider,platform,status,last_seen_at,created_at,updated_at FROM push_devices WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      notificationDeliveries: await this.exportRows('SELECT id,notification_id,channel,status,attempts,next_attempt_at,created_at,updated_at FROM notification_deliveries WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id),
      auditLog: (await this.exportRows('SELECT id,entity,entity_id,action,metadata,created_at FROM audit_log WHERE actor_id=? ORDER BY created_at DESC,id DESC', user.id))
        .map((r) => ({ id:r.id, actor:'self', entity:r.entity,
          entityId:(r.entity==='user' && r.entity_id===user.id) || (r.entity==='order' && orderRows.some((o) => o.id===r.entity_id)) ? r.entity_id : null,
          action:r.action,
          metadata:sanitizeMetadata((() => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } })(), { forExport:true }),
          createdAt:r.created_at })),
    };
    const supportThreadRows = await this.exportRows('SELECT id,order_id,subject,category,status,first_response_at,last_message_at,closed_at,created_at,updated_at FROM support_threads WHERE user_id=? ORDER BY created_at DESC,id DESC', user.id);
    collections.supportThreads = [];
    for (const t of supportThreadRows) {
      const msgs = await this.exportRows('SELECT sender_id,sender_role,body,created_at FROM support_messages WHERE thread_id=? AND is_internal=0 ORDER BY created_at,id', t.id);
      collections.supportThreads.push({ id:t.id, orderId:t.order_id, subject:t.subject, category:t.category, status:t.status,
        firstResponseAt:t.first_response_at, lastMessageAt:t.last_message_at, closedAt:t.closed_at, createdAt:t.created_at, updatedAt:t.updated_at,
        messages: msgs.map((m) => ({ direction:m.sender_id===user.id?'sent_by_me':'support', senderRole:m.sender_role, body:m.body, createdAt:m.created_at })) });
    }
    collections.supportMessagesSent = (await this.exportRows(`SELECT m.id,m.thread_id,m.sender_role,m.body,m.is_internal,m.created_at FROM support_messages m
      JOIN support_threads t ON t.id=m.thread_id WHERE m.sender_id=? AND t.user_id<>? ORDER BY m.created_at DESC,m.id DESC`, user.id, user.id))
      .map((m) => ({ id:m.id, threadId:m.thread_id, senderRole:m.sender_role, body:m.body, internal:Boolean(m.is_internal), createdAt:m.created_at }));
    const balances = await this.db.one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    return { exportedAt: nowIso(), account: await this.publicUser(user),
      balances: { fareCreditBalance: balances.fare_credit_balance || 0, feeExemptOrders: await this.feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }), negotiationPoints: wallet?.balance || 0 },
      ...collections,
      exportMeta: exportCompletenessMeta(
        Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])), 1000,
        (() => { const s = this.exportCapState; this.exportCapState = null; return s; })()) };
  }
  async deletionBlockers(user) {
    const blockers = [];
    if ((await this.db.one("SELECT COUNT(*) c FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled')", user.id, user.id)).c)
      blockers.push({ code:'active_order', message:'لا يمكن حذف الحساب أثناء وجود طلب نشط أو نزاع مفتوح' });
    if ((await this.db.one("SELECT COUNT(*) c FROM complaints WHERE (reporter_id=? OR against_id=?) AND status NOT IN ('proven','rejected','resolved')", user.id, user.id)).c)
      blockers.push({ code:'open_complaint', message:'لا يمكن حذف الحساب أثناء وجود شكوى مفتوحة؛ انتظر قرارها أو تواصل مع الدعم' });
    if ((await this.db.one("SELECT COUNT(*) c FROM support_threads WHERE user_id=? AND status<>'closed'", user.id)).c)
      blockers.push({ code:'open_support_thread', message:'لا يمكن حذف الحساب أثناء وجود محادثة دعم مفتوحة؛ انتظر إغلاقها أو اطلب إغلاقها من خدمة العملاء' });
    if ((await this.db.one("SELECT COUNT(*) c FROM point_purchases WHERE captain_id=? AND status IN ('pending','disputed')", user.id)).c)
      blockers.push({ code:'pending_point_purchase', message:'لا يمكن حذف الحساب أثناء وجود عملية شراء نقاط معلقة' });
    const balances = await this.db.one('SELECT fare_credit_balance,fee_exempt_orders FROM users WHERE id=?', user.id) || {};
    const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', user.id);
    const stamp = nowIso();
    const activeExemptionGrants = (await this.db.one(`SELECT COUNT(*) c FROM fee_exemptions
      WHERE user_id=? AND status='active'
        AND (expires_at IS NULL OR expires_at>?)
        AND (kind<>'orders' OR orders_remaining>0)`, user.id, stamp)).c;
    if (Number(balances.fare_credit_balance || 0) !== 0 || await this.feeExemptOrdersTotal({ id: user.id, fee_exempt_orders: balances.fee_exempt_orders }) !== 0 || activeExemptionGrants > 0 || Number(wallet?.balance || 0) !== 0)
      blockers.push({ code:'positive_balance', message:'لا يمكن حذف الحساب ولديك رصيد أو نقاط أو إعفاءات متبقية أو قادمة أو مبلغ مستحق؛ استخدمها أو سوّها أو تواصل مع الدعم' });
    return blockers;
  }
  // Lazy, truthful expiry: only a stored server expiry can expire an
  // offer. Legacy offers without expires_at are never given an invented
  // deadline. Expiring the last pending offer returns an open order to
  // published; remaining negotiations keep the negotiating state.
  async expirePendingOffers(orderId = null) {
    const stamp = nowIso();
    // Capture the exact offers first so expiry can be announced to BOTH
    // parties once. Notification inserts are guarded by this run's
    // updated_at stamp, so a concurrent expiry run cannot duplicate
    // them. The global run is capped; the next minute continues.
    const expiring = orderId
      ? await this.db.all(`SELECT offers.id, offers.order_id, offers.captain_id, offers.fare, orders.customer_id
          FROM offers JOIN orders ON orders.id=offers.order_id
          WHERE offers.order_id=? AND offers.status='pending'
            AND offers.expires_at IS NOT NULL AND offers.expires_at<=?
          ORDER BY offers.expires_at ASC, offers.id ASC`, orderId, stamp)
      : await this.db.all(`SELECT offers.id, offers.order_id, offers.captain_id, offers.fare, orders.customer_id
          FROM offers JOIN orders ON orders.id=offers.order_id
          WHERE offers.status='pending'
            AND offers.expires_at IS NOT NULL AND offers.expires_at<=?
          ORDER BY offers.expires_at ASC, offers.id ASC LIMIT 500`, stamp);
    if (!expiring.length) return 0;
    const statements = [];
    const updateIndexes = [];
    for (const offer of expiring) {
      updateIndexes.push(statements.length);
      statements.push([`UPDATE offers SET status='expired', updated_at=?
        WHERE id=? AND status='pending' AND expires_at IS NOT NULL AND expires_at<=?`,
        [stamp, offer.id, stamp]]);
      const guard = {
        sql: "EXISTS (SELECT 1 FROM offers WHERE id=? AND status='expired' AND updated_at=?)",
        params: [offer.id, stamp],
      };
      statements.push(...await this.notifyStatements(offer.customer_id, 'انتهى عرض كابتن',
        `عرض الأجرة ${offer.fare} جنيهًا انتهى. اختار عرضًا تاني أو استنى عرض جديد.`,
        offer.order_id, guard));
      statements.push(...await this.notifyStatements(offer.captain_id, 'انتهى عرضك',
        `عرضك بأجرة ${offer.fare} جنيهًا انتهى. ما اتبعتش عرض جديد تلقائيًا؛ لو الطلب لسه مفتوح تقدر تبعت بنفسك.`,
        offer.order_id, guard));
    }
    for (const affectedOrderId of [...new Set(expiring.map((o) => o.order_id))]) {
      statements.push([`UPDATE orders SET status=CASE
          WHEN NOT EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending')
            THEN 'published'
          WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id
            AND status='pending' AND kind='negotiate') THEN 'negotiating'
          ELSE 'offers_available' END,
          updated_at=?
        WHERE id=? AND status IN ('published','offers_available','negotiating','awaiting_customer_approval')`,
        [stamp, affectedOrderId]]);
    }
    const results = await this.db.batch(statements);
    return updateIndexes.reduce((sum, index) => sum + changesOf(results[index]), 0);
  }
  async offerView(offer, viewer = null, order = null, prefetched = null) {
    const captain = prefetched ? (prefetched.users.get(offer.captain_id) || null)
      : await this.db.one('SELECT * FROM users WHERE id=?', offer.captain_id);
    const fee = feeForFare(offer.fare, prefetched ? prefetched.feeTiers : await this.feeTiers());
    const stats = captain ? (prefetched
      ? prefetched.stats.get(`${captain.id}|captain`)
      : await this.userStats(captain.id, 'captain')) : null;
    const status = isOfferExpired(
      { status: offer.status, expiresAt: offer.expires_at },
    ) ? 'expired' : offer.status;
    // Before selection the customer compares fare, vehicle, rating and
    // trust only: first name, no plate, phone or address. The captain
    // who made the offer and staff with order access keep the full row;
    // after acceptance the selected captain is exposed via order.captain.
    const ordersViewCap = prefetched ? prefetched.ordersViewCap : Boolean(viewer && await this.hasCap('orders.view', viewer));
    const fullIdentity = Boolean(viewer && (
      viewer.id === offer.captain_id || ordersViewCap
      || (status === 'accepted' && order && viewer.id === order.customer_id)
    ));
    // Captain economics and activity/ranking statistics are the captain's
    // own business: only the captain and orders.view staff see them. The
    // customer compares the same public fields on every offer — first
    // name, vehicle, rating/count, completed orders and public trust —
    // plus the fare and the clear customer total. Keys stay present with
    // null/false so every offer keeps one unified shape.
    const captainPrivateVisible = Boolean(viewer && (
      viewer.id === offer.captain_id || ordersViewCap));
    const publicStats = captain ? publicTrustStats(stats) : null;
    const purchaseLimit = order?.type === 'purchase'
      ? Math.max(Number(order.purchase_estimate || 0),
        Number(order.approved_purchase_limit ?? 0),
        order.price_approval_status === 'approved'
          ? Number(order.actual_purchase_amount || 0) : 0)
      : 0;
    const customerFeeCalc = order ? customerFeeForOrder(
      customerFeeBase(offer.fare, purchaseLimit),
      prefetched ? (prefetched.customerCompletedCounts.get(order.customer_id) ?? 0)
        : await this.customerCompletedOrders(order.customer_id)) : null;
    return {
      id: offer.id, orderId: offer.order_id, captainId: offer.captain_id,
      captain: captain ? {
        id: captain.id,
        name: fullIdentity ? captain.name : publicOfferCaptainName(captain.name),
        vehicleType: captain.vehicle_type,
        vehiclePlate: fullIdentity ? captain.vehicle_plate : null,
        verificationStatus: captain.verification_status,
        stats: captainPrivateVisible ? publicStats : {
          completedOrders: publicStats.completedOrders,
          averageRating: publicStats.averageRating,
          ratingsCount: publicStats.ratingsCount,
        },
        trust: this.trustForUser(captain, stats),
        activityRank: captainPrivateVisible ? activityRank(stats, 'captain') : null,
        rankingEligible: captainPrivateVisible
          && (stats.effectiveCompletedOrders ?? stats.completedOrders) >= RANKING_MIN_COMPLETED,
      } : null,
      kind: offer.kind, fare: offer.fare, status,
      customerPurchaseLimit: order ? purchaseLimit : null,
      customerFee: customerFeeCalc ? customerFeeCalc.fee : null,
      customerFeeBase: customerFeeCalc ? customerFeeCalc.base : null,
      customerFeeFreeApplied: customerFeeCalc ? customerFeeCalc.freeApplied : false,
      customerFeeEstimated: Boolean(customerFeeCalc),
      customerTotalBeforeFareCredit: order
        ? money(purchaseLimit + Number(offer.fare || 0) + (customerFeeCalc?.fee || 0)) : null,
      platformFee: captainPrivateVisible ? fee : null,
      captainDebtDueEstimate: captainPrivateVisible && fee !== null && customerFeeCalc
        ? money(fee + customerFeeCalc.fee) : null,
      captainNet: captainPrivateVisible && fee !== null
        ? money(offer.fare - fee) : null,
      feeNeedsAdminConfig: captainPrivateVisible ? fee === null : null,
      createdAt: offer.created_at,
      expiresAt: offer.expires_at || null,
    };
  }
  // DB-12: reading an order never writes. Offer/code expiry is displayed
  // from stored expires_at and persisted by cron + mutation paths only.
  async orderView(order, viewer = null, prefetched = null, { includeInvoiceData = true } = {}) {
    const [customer, captain, allOfferRows] = prefetched
      ? [prefetched.users.get(order.customer_id) || null,
        order.captain_id ? (prefetched.users.get(order.captain_id) || null) : null,
        prefetched.offersByOrder.get(order.id) || []]
      : await Promise.all([
        this.db.one('SELECT * FROM users WHERE id=?', order.customer_id),
        order.captain_id ? this.db.one('SELECT * FROM users WHERE id=?', order.captain_id) : null,
        // Arrival order only: no distance, rating, rank or paid-priority sort.
        this.db.all('SELECT * FROM offers WHERE order_id=? ORDER BY created_at ASC, id ASC', order.id),
      ]);
    const ordersViewCap = prefetched ? prefetched.ordersViewCap
      : (viewer ? await this.hasCap('orders.view', viewer) : false);
    // A captain sees only their own offers; the customer and an explicit
    // orders.view holder see all (capability, not role alone).
    const offerRows = allOfferRows.filter((offer) => viewer && (
      viewer.id === order.customer_id || viewer.id === offer.captain_id
      || ordersViewCap
    ));
    const activeCaptainStages = ['captain_selected','en_route_pickup','arrived_pickup','awaiting_price_approval','purchased_or_received','en_route_customer','delivered'];
    const privilegedViewer = Boolean(viewer && (viewer.id === order.customer_id
      || ordersViewCap
      || (viewer.id === order.captain_id && activeCaptainStages.includes(order.status))));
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
    const pickupArea = approximateArea(order.pickup_address, 'منطقة الاستلام تقريبًا');
    const dropoffArea = approximateArea(order.dropoff_address, 'منطقة التوصيل تقريبًا');
    const viewerIsParty = Boolean(viewer && (viewer.id === order.customer_id || viewer.id === order.captain_id));
    const priorCompleted = prefetched
      ? (prefetched.customerCompletedCounts.get(order.customer_id) ?? 0)
      : await this.customerCompletedOrders(order.customer_id);
    const [customerStats, captainStats, offers, myRating] = prefetched
      ? [customer ? prefetched.stats.get(`${customer.id}|customer`) : null,
        captain ? prefetched.stats.get(`${captain.id}|captain`) : null,
        await Promise.all(offerRows.map((offer) => this.offerView(offer, viewer, order, prefetched))),
        viewerIsParty && prefetched.myRatings.has(order.id) ? { found: 1 } : null]
      : await Promise.all([
        customer ? this.userStats(customer.id, 'customer') : null,
        captain ? this.userStats(captain.id, 'captain') : null,
        Promise.all(offerRows.map((offer) => this.offerView(offer, viewer, order))),
        viewerIsParty
          ? this.db.one('SELECT 1 found FROM ratings WHERE order_id=? AND rater_id=?', order.id, viewer.id)
          : null,
      ]);
    return {
      id: order.id, type: order.type, status: order.status,
      customer: customer ? {
        id: privilegedViewer ? customer.id : null, name: privilegedViewer ? customer.name : null,
        phone: privilegedViewer ? (String(customer.phone || '').startsWith('google:') ? '' : customer.phone) : undefined,
        stats: publicTrustStats(customerStats), trust: this.trustForUser(customer, customerStats), activityRank: activityRank(customerStats, 'customer'),
      } : null,
      captain: captain ? {
        id: canSeeCaptainIdentity ? captain.id : null, name: canSeeCaptainIdentity ? captain.name : null,
        phone: canSeeCaptainContact ? (String(captain.phone || '').startsWith('google:') ? '' : captain.phone) : undefined,
        vehicleType: captain.vehicle_type,
        vehiclePlate: canSeeCaptainContact ? captain.vehicle_plate : null, verificationStatus: captain.verification_status, stats: publicTrustStats(captainStats), trust: this.trustForUser(captain, captainStats), activityRank: activityRank(captainStats, 'captain'),
      } : null,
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
      ...(() => {
        const exactDistanceKm = haversineKm(order.pickup_lat, order.pickup_lng, order.dropoff_lat, order.dropoff_lng);
        return {
          distanceKm: exactDistanceKm === null ? null
            : (privilegedViewer ? exactDistanceKm : Math.ceil(exactDistanceKm * 2) / 2),
          distanceKind: exactDistanceKm === null ? null : 'straight_line_estimate',
          distanceLabel: exactDistanceKm === null ? null : 'مسافة مستقيمة تقريبية، ليست مسافة الطريق أو وقت الوصول',
        };
      })(),
      details: privilegedViewer ? order.details : null, quantity: order.quantity, notes: exactLocation ? order.notes : null,
      passengerCount: order.passenger_count, vehiclePreference: order.vehicle_preference,
      vehicleType: order.ride_vehicle_type || (order.type === 'ride' ? 'taxi' : null), preferredCaptainGender: order.preferred_captain_gender || 'any',
      passengerGender: order.type === 'ride' && (((order.ride_vehicle_type || 'taxi') === 'motorcycle' && genderDecisionWindow) || privilegedViewer) ? this.passengerGenderOf(order) : null,
      passengerRelationship: privilegedViewer ? order.passenger_relationship : null,
      passengerName: privilegedViewer ? order.passenger_name : null,
      passengerPhone: privilegedViewer ? order.passenger_phone : null,
      recipientName: privilegedViewer ? order.recipient_name : null,
      recipientPhone: privilegedViewer ? order.recipient_phone : null,
      stops: exactLocation ? order.stops : null,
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
        const dueBase = customerFeeBase(fare,
          isPurchase ? (finalPurchaseAmount ?? publicAuthorizedLimit) : 0);
        const dueCalc = customerFeeForOrder(dueBase, priorCompleted);
        const estCalc = customerFeeForOrder(
          customerFeeBase(fare, isPurchase ? publicAuthorizedLimit : 0), priorCompleted);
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
            : money(Math.max(0, proposedPurchaseAmount - authorizedPurchaseLimit)),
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
            CUSTOMER_FREE_FEE_ORDERS - priorCompleted),
          captainDebtDue: feeViewer
            ? money((order.platform_fee ?? order.standard_platform_fee ?? 0) + customerFee)
            : null,
          estimatedCustomerTotal: money(publicAuthorizedLimit + fare
            + (order.status === 'cancelled' ? 0 : (estCalc?.fee ?? 0))),
          customerDueTotal: money((finalPurchaseAmount ?? publicAuthorizedLimit) + fare
            + customerFee - (moneyViewer ? (order.fare_credit_applied || 0) : 0)),
        };
      })(),
      deliveryConfirmation: await this.deliveryConfirmationView(order, viewer,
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
      myRatingSubmitted: Boolean(myRating),
      ratingWindowEndsAt: order.status === 'completed'
        ? ratingDeadline(order.completed_at || order.updated_at || order.created_at) : null,
      promisedMinutes: order.promised_minutes ?? null,
      offers, createdAt: order.created_at, updatedAt: order.updated_at, completedAt: order.completed_at,
    };
  }
  // DB-12: one page of orders in a constant number of queries (offers,
  // users, batch stats, fee tiers, capability, delivery codes, my ratings),
  // however large the page or however many offers each order carries.
  async orderListViews(orders, viewer = null) {
    if (!orders.length) return [];
    const orderIdsJson = JSON.stringify(orders.map((o) => o.id));
    const inIds = 'IN (SELECT value FROM json_each(?))';
    const [offerRows, feeTiers, ordersViewCap, deliveryCodeRows, myRatingRows] = await Promise.all([
      this.db.all(`SELECT * FROM offers WHERE order_id ${inIds} ORDER BY created_at ASC, id ASC`, orderIdsJson),
      this.feeTiers(),
      viewer ? this.hasCap('orders.view', viewer) : false,
      this.db.all(`SELECT * FROM delivery_confirmation_codes WHERE order_id ${inIds}
        AND rowid IN (SELECT MAX(rowid) FROM delivery_confirmation_codes
          WHERE order_id ${inIds} GROUP BY order_id)`, orderIdsJson, orderIdsJson),
      viewer ? this.db.all(`SELECT order_id FROM ratings WHERE rater_id=? AND order_id ${inIds}`,
        viewer.id, orderIdsJson) : [],
    ]);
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
    const userRows = await this.db.all(
      `SELECT * FROM users WHERE id ${inIds}`, JSON.stringify([...userIds]));
    const users = new Map(userRows.map((u) => [u.id, u]));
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
    const [stats, completedCountRows] = await Promise.all([
      this.userStatsBatch(statEntries),
      this.db.all(`SELECT customer_id, COUNT(*) c FROM orders
        WHERE status='completed' AND customer_id ${inIds} GROUP BY customer_id`,
        JSON.stringify([...new Set(orders.map((o) => o.customer_id))])),
    ]);
    const prefetched = {
      users, offersByOrder, stats, feeTiers, ordersViewCap,
      deliveryCodes: new Map(deliveryCodeRows.map((r) => [r.order_id, r])),
      myRatings: new Set(myRatingRows.map((r) => r.order_id)),
      customerCompletedCounts: new Map(completedCountRows
        .map((r) => [r.customer_id, Number(r.c || 0)])),
    };
    return Promise.all(orders.map((order) => this.orderView(order, viewer, prefetched, { includeInvoiceData: false })));
  }
  async capabilitiesFor(user = this.user) {
    if (!user || !PRIVILEGED_ROLES.includes(user.role)) return [];
    const caps = new Set(ROLE_CAPABILITY_DEFAULTS[user.role] || []);
    const grants = await this.db.all(`SELECT * FROM capability_grants WHERE revoked_at IS NULL
      AND ((COALESCE(effect,'grant')='deny' AND (expires_at IS NULL OR expires_at>?))
        OR (COALESCE(effect,'grant')='grant' AND expires_at IS NOT NULL AND expires_at>?
          AND julianday(expires_at)-julianday(created_at)<=90.000001))
      AND ((subject_type='role' AND subject_id=?) OR (subject_type='user' AND subject_id=?))`, nowIso(), nowIso(), user.role, user.id);
    for (const g of grants) if (CAPABILITY_KEYS.includes(g.capability) && g.effect !== 'deny') caps.add(g.capability);
    for (const g of grants) if (g.effect === 'deny') caps.delete(g.capability);
    if (user.role === 'support') {
      caps.delete('coupons.view'); caps.delete('coupons.manage');
      caps.delete('trust.manage');
      caps.delete('fees.view'); caps.delete('fees.tiers');
    }
    return [...caps];
  }
  async hasCap(cap, user = this.user) { return Boolean(user && (await this.capabilitiesFor(user)).includes(cap)); }
  async requireCap(cap) {
    this.requireRole(PRIVILEGED_ROLES);
    if (!(await this.hasCap(cap))) {
      try { await this.audit(this.user.id, 'capability', cap, 'denied', { capability: cap, actorRole: this.user.role }); } catch { /* never mask the 403 */ }
      const e = httpError(403, 'هذا الإجراء خارج صلاحياتك الممنوحة'); e.code = 'capability_required'; e.capability = cap; throw e;
    }
  }
  async dashboardStats(kind) {
    let cache = adminStatsCaches.get(this.db.binding);
    if (!cache) { cache = { home: null, overview: null }; adminStatsCaches.set(this.db.binding, cache); }
    const now = Date.now();
    if (cache[kind]?.expiresAt > now) return { ...cache[kind].value };
    if (kind === 'home' && cache.overview?.expiresAt > now) {
      const { pendingCaptains, orders, openComplaints, waitingSupportThreads } = cache.overview.value;
      return { pendingCaptains, orders, openComplaints, waitingSupportThreads };
    }
    const row = kind === 'home' ? await this.db.one(`WITH u AS (
        SELECT COALESCE(SUM(verification_status='pending' AND ${CAPTAIN_ACCOUNT_SQL}),0) pendingCaptains FROM users),
      o AS (SELECT COUNT(*) orders FROM orders),
      c AS (SELECT COALESCE(SUM(status IN ('open','reviewing')),0) openComplaints FROM complaints),
      t AS (SELECT COALESCE(SUM(status IN ('open','pending','waiting_staff','assigned')),0) waitingSupportThreads FROM support_threads)
      SELECT * FROM u,o,c,t`) : await this.db.one(`WITH u AS (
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
    cache[kind] = { value, expiresAt: now + ADMIN_STATS_CACHE_TTL_MS };
    return { ...value };
  }
  async dashboardListSection(section, url, user) {
    // Each section answers to its OWN capability (Node parity): granting
    // support accounting.view opens the ledger only, never audit/trust/
    // safety/phone/provider/notification sections.
    const caps = new Set(await this.capabilitiesFor(user));
    const supportScoped = user.role === 'support';
    const forbidden = () => { throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden'); };
    if (section === 'coupons' && user.role === 'support') {
      throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
    }
    if (user.role === 'support' && ['purchases', 'fee-tiers'].includes(section)) forbidden();
    const needed = DASHBOARD_SECTION_CAPS[section];
    if (needed && !caps.has(needed)) forbidden();
    if (section === 'providers') {
      return { section, stats: {}, providers: this.providers, pagination: {} };
    }

    const descPage = async (key, table, columns, tsColumn, mapRow = (row) => row) => {
      const page = pageParams(url, { arity: 2 });
      const rows = await this.db.all(`SELECT ${columns} FROM ${table}
        ${page.cursor ? `WHERE (${tsColumn}<? OR (${tsColumn}=? AND id<?))` : ''}
        ORDER BY ${tsColumn} DESC, id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []), page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row[tsColumn], row.id]);
      return { section, stats: {}, [key]: sliced.page.map(mapRow),
        pagination: { [key]: sliced.pagination } };
    };

    if (section === 'captain-applications') {
      // Dedicated hiring queue (Node parity, P1-2): pending captains
      // oldest-first, each with ALL of their own document metadata;
      // never assembled from generic newest-30 pages. Image bytes stay
      // behind the audited documents.view route, metadata itself only
      // for documents.view holders.
      const page = pageParams(url, { arity: 2 });
      const rows = await this.db.all(`SELECT * FROM users
        WHERE verification_status='pending' AND ${CAPTAIN_ACCOUNT_SQL}
        ${page.cursor ? 'AND (created_at>? OR (created_at=? AND id>?))' : ''}
        ORDER BY created_at ASC, id ASC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      const canViewDocuments = caps.has('documents.view');
      const captainApplications = [];
      for (const row of sliced.page) {
        const docState = await this.captainDocumentState(row);
        captainApplications.push({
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
            ? (await this.db.all(`SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,
                 review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,
                 image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
                 EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
                   AND other.captain_id<>captain_documents.captain_id
                   AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts
               FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC`, row.id))
              .map((doc) => this.captainDocumentView(doc))
            : [],
          documentsHidden: !canViewDocuments,
          missingDocuments: docState.missing,
          documentStatuses: docState.statuses,
          documentsComplete: docState.complete,
        });
      }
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
      const rows = await this.db.all(`SELECT * FROM complaints ${scope} ${cursorWhere}
        ORDER BY ${priority} ASC, ${due} ASC, id ASC LIMIT ?`,
        ...(supportScoped ? [user.id] : []),
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1], page.cursor[1], page.cursor[2]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [
        ['open', 'reviewing'].includes(row.status) ? 0 : 1,
        row.sla_due_at || row.created_at, row.id]);
      return { section, stats: {},
        complaints: sliced.page.map((row) => supportScoped
          ? this.supportComplaintView(row) : this.complaintView(row)),
        pagination: { complaints: sliced.pagination } };
    }
    if (section === 'documents') {
      // Listing metadata needs documents.view; deciding needs the separate
      // documents.review capability on the review route.
      if (!(await this.hasCap('documents.view', user))) {
        const e = httpError(403, 'هذا الإجراء خارج صلاحياتك الممنوحة', 'capability_required');
        e.capability = 'documents.view'; throw e;
      }
      await this.expireCaptainDocuments();
      return descPage('captainDocuments', 'captain_documents',
        `id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,
         review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,
         image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
         EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
           AND other.captain_id<>captain_documents.captain_id
           AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts`,
        'created_at', (row) => this.captainDocumentView(row));
    }
    if (section === 'purchases') {
      // Captain name travels with the purchase so a money decision is
      // never made blind on a raw account id; points.manage gates the
      // section above and support is hard-blocked from it.
      const page = pageParams(url, { arity: 2 });
      const rows = await this.db.all(`SELECT p.*, u.name AS captain_name
        FROM point_purchases p LEFT JOIN users u ON u.id=p.captain_id
        ${page.cursor ? 'WHERE (p.created_at<? OR (p.created_at=? AND p.id<?))' : ''}
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
        ...(page.cursor ? [page.cursor[0], page.cursor[0], page.cursor[1]] : []),
        page.limit + 1);
      const sliced = pageSlice(rows, page.limit, (row) => [row.created_at, row.id]);
      return { section, stats: {},
        pointPurchases: sliced.page.map((row) => this.purchaseView(row)),
        pagination: { pointPurchases: sliced.pagination } };
    }
    if (section === 'coupons') return descPage('coupons', 'coupons', '*', 'created_at', (row) => this.couponView(row));
    if (section === 'fee-tiers') {
      const page = pageParams(url, { arity: 2 });
      const rows = await this.db.all(`SELECT * FROM fee_tiers WHERE active=1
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
      const rows = await this.db.all(`SELECT f.*, u.name AS user_name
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
      const rows = await this.db.all(`SELECT ti.*, u.name AS user_name,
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
      return { section, stats: {}, trustIncidents: sliced.page.map((row) => this.trustIncidentView(row)),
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
      const rows = await this.db.all(`SELECT d.id,d.notification_id,d.user_id,d.device_id,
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
  // Net relief (Node parity): relief rows plus reversals OF relief rows.
  async feeReliefTotal(orderId) {
    const row = await this.db.one(`SELECT COALESCE(SUM(amount),0) total FROM ledger WHERE order_id=?
      AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
        OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
          WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
            AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))`,
      orderId, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES);
    return Number(row?.total || 0);
  }
  async feeCapPlan(order, currentFee) {
    const priorRelief = await this.feeReliefTotal(order.id);
    const originalFee = money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    return { priorRelief, originalFee, supportFloor, supportMaxRelief: money(originalFee - supportFloor) };
  }
  assertFeeReductionWithinCap(user, plan, currentFee, reduction) {
    if (user.role === 'support') {
      if (reduction > plan.supportMaxRelief + 0.001 || plan.priorRelief + reduction > plan.supportMaxRelief + 0.001
        || currentFee - reduction < plan.supportFloor - 0.001) {
        throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
      }
    } else if (plan.priorRelief + reduction > plan.originalFee + 0.001) {
      throw httpError(409, 'تعديل الرسوم يتعارض مع تخفيضات مسجلة سابقة على الطلب', 'fee_adjustment_conflict');
    }
  }
  // Node parity: one calculation for preview AND execution. Support
  // percent is of the ORIGINAL fee, prior relief counts toward the
  // cumulative 50% cap; admin/developer percent is of the current fee.
  async feeAdjustmentCalculation(user, order, body = {}) {
    const mode = String(body.mode || 'waive');
    if (!['waive','reduce','refund','percent','fixed'].includes(mode)) {
      throw httpError(422, 'نوع تعديل الرسوم غير صحيح');
    }
    const currentFee = money(Number(order.platform_fee
      ?? order.standard_platform_fee
      ?? feeForFare(order.final_fare || order.proposed_fare, await this.feeTiers()) ?? 0));
    const plan = await this.feeCapPlan(order, currentFee);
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
    // amount keeps the legacy full-fee meaning (Node parity).
    const amount = ['reduce','fixed'].includes(mode) ? Number(body.amount || 0)
      : mode === 'refund' && body.amount !== undefined && body.amount !== null ? Number(body.amount) : null;
    let reduction = currentFee;
    if (mode === 'percent') reduction = money((user.role === 'support' ? plan.originalFee : currentFee) * percent / 100);
    if (['reduce','fixed'].includes(mode) || (mode === 'refund' && amount !== null)) reduction = money(Math.min(currentFee, Math.max(0, amount)));
    const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
    const remainingRelief = money(Math.max(0, reliefCap - plan.priorRelief));
    const maxReduction = money(Math.min(currentFee, remainingRelief));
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
      requestedReduction: reduction, reduction, nextFee: money(currentFee - reduction),
      allowed: !code, code, message };
  }
  async captainFeeOrderView(order, priorRelief = 0) {
    const currentFee = money(Number(order.platform_fee
      ?? order.standard_platform_fee
      ?? feeForFare(order.final_fare || order.proposed_fare, await this.feeTiers()) ?? 0));
    const originalFee = money(order.standard_platform_fee ?? (currentFee + priorRelief));
    const supportFloor = Math.ceil(originalFee * 50) / 100;
    const supportMaxRelief = money(originalFee - supportFloor);
    return { id: order.id, captainId: order.captain_id, type: order.type, status: order.status,
      details: order.details, proposedFare: order.proposed_fare, finalFare: order.final_fare,
      platformFee: currentFee, standardPlatformFee: originalFee,
      customerFee: order.customer_fee ?? null,
      customerFeeFreeApplied: Boolean(order.customer_fee_free_applied),
      captainDailyFreeApplied: Boolean(order.captain_daily_free_applied),
      debtDue: order.debt_applied_at
        ? money(currentFee + Number(order.customer_fee || 0)) : null,
      createdAt: order.created_at, completedAt: order.completed_at,
      feeAdjustmentPreview: { orderId: order.id, currentFee, originalFee, priorRelief,
        supportMaxRelief, supportFloor,
        remainingRelief: money(Math.max(0, supportMaxRelief - priorRelief)) } };
  }
  isSuperAccount(target) { return Boolean(target && (baseRole(target) === 'developer' || grantedRoles(target).includes('developer'))); }
  privilegedRolesOf(target) {
    return [...new Set([baseRole(target), ...grantedRoles(target)])]
      .filter((role) => PRIVILEGED_ROLES.includes(role));
  }
  async assertUserDisciplineAllowed(actor, target, action, body = {}) {
    if (!['ban','close','reactivate','suspend','activate','lift-order-suspension','lift-trust-probation','revoke_sessions','force_profile'].includes(action)) return;
    const deny = async (message, code) => {
      await this.audit(actor.id, 'user', target.id, 'discipline_denied', { action, code });
      throw httpError(403, message, code);
    };
    if (target.id === actor.id) await deny('لا يمكنك حظر أو إغلاق أو رفع إيقاف حسابك بنفسك؛ يحتاج مسؤولًا آخر', 'discipline_self_forbidden');
    if (this.isSuperAccount(target) && actor.role !== 'developer') await deny('حساب المطور محمي؛ الإجراء للمطور فقط', 'super_account_protected');
    if (actor.role === 'support' && this.privilegedRolesOf(target).length)
      await deny('خدمة العملاء لا تحظر أو تغلق أو ترفع إيقاف حساب له صلاحيات إدارية', 'support_privileged_target_forbidden');
    if (actor.role === 'support' && action === 'close')
      await deny('إغلاق الحساب للمدير والمطور فقط؛ خدمة العملاء تحظر مؤقتًا بمدة محددة', 'support_close_forbidden');
    if (actor.role === 'support' && action === 'ban' && body.permanent === true)
      await deny('الحظر الدائم للمدير والمطور فقط', 'support_permanent_ban_forbidden');
    if (actor.role === 'support' && ['ban','suspend'].includes(action)
      && (typeof body.durationHours !== 'number' || !Number.isFinite(body.durationHours)
        || body.durationHours <= 0 || body.durationHours > 720))
      await deny('حظر خدمة العملاء مؤقت بمدة محددة لا تزيد عن شهر؛ الأطول يحتاج مديرًا أو مطورًا', 'support_ban_duration_limit');
  }
  assertNotSelfDealing(actor, beneficiaryId, order = null) {
    if (beneficiaryId && beneficiaryId === actor.id)
      throw httpError(403, 'لا يمكنك منح أو تسوية قيمة مالية لنفسك؛ يحتاج مسؤولًا آخر', 'financial_self_dealing_forbidden');
    if (order && [order.customer_id, order.captain_id].includes(actor.id))
      throw httpError(403, 'لا يمكنك تعديل رسوم أو تسوية طلب أنت طرف فيه؛ يحتاج مسؤولًا آخر', 'financial_self_dealing_forbidden');
  }
  cleanReason(body, required = true) {
    const raw = body?.reason ?? body?.note;
    if (raw !== undefined && raw !== null && typeof raw !== 'string')
      throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_invalid');
    const reason = String(raw || '').trim();
    if (reason.length > 500) throw httpError(422, 'السبب أطول من الحد المسموح (500 حرف)', 'reason_too_long');
    if (required && reason.length < 3) throw httpError(422, 'اكتب سببًا واضحًا للإجراء', 'reason_required');
    return reason || null;
  }
  cleanManagerNote(body, required = false) {
    const raw = body?.managerNote;
    if (raw !== undefined && raw !== null && typeof raw !== 'string')
      throw httpError(422, 'ملاحظة المدير غير صحيحة', 'manager_note_invalid');
    const note = String(raw || '').trim();
    if (note.length > 500) throw httpError(422, 'ملاحظة المدير أطول من الحد المسموح (500 حرف)', 'manager_note_too_long');
    if (required && note.length < 3) throw httpError(422, 'ملاحظة للمدير إلزامية مع خصم خدمة العملاء', 'manager_note_required');
    return note || null;
  }
  supportPreviewText(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  }
  async supportThreadView(t, viewer = this.user) {
    if (!t) return null;
    const isOwner = viewer && viewer.id === t.user_id;
    const staffViewer = viewer && PRIVILEGED_ROLES.includes(viewer.role) && !isOwner;
    // List queries JOIN owner/assignee (owner_* / assignee_*) so an inbox
    // page is one query, not two per thread; single-thread callers fall back.
    const owner = !staffViewer ? null
      : t.owner_id !== undefined ? (t.owner_id ? { id: t.owner_id, name: t.owner_name, role: t.owner_role, status: t.owner_status, verification_status: t.owner_verification_status } : null)
      : await this.db.one('SELECT id,name,role,status,verification_status FROM users WHERE id=?', t.user_id);
    const assignee = !staffViewer || !t.assigned_to ? null
      : t.assignee_id !== undefined ? (t.assignee_id ? { id: t.assignee_id, name: t.assignee_name, role: t.assignee_role } : null)
      : await this.db.one('SELECT id,name,role FROM users WHERE id=?', t.assigned_to);
    const ordinarySupport = staffViewer && viewer.role === 'support';
    // Preview privacy (Node parity): latest PUBLIC message only,
    // truncated, for every viewer; internal notes never preview.
    const previewRow = t.last_message_preview !== undefined
      ? { body: t.last_message_preview, created_at: t.last_message_preview_at, sender_role: t.last_message_preview_role }
      : await this.db.one(`SELECT body,created_at,sender_role FROM support_messages
          WHERE thread_id=? AND is_internal=0 ORDER BY created_at DESC, id DESC LIMIT 1`, t.id);
    const lastMessage = this.supportPreviewText(previewRow?.body);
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
  supportEventStatement(threadId, actor, eventType, { fromStatus = null, toStatus = null, assigneeId = null, cycleNo = 1, metadata = {}, at = null, guard = null } = {}) {
    const params = [newId('sev'), threadId, actor?.id || null, actor?.role || null, eventType,
      fromStatus, toStatus, assigneeId, Math.max(1, Number(cycleNo) || 1),
      JSON.stringify(metadata || {}), at || nowIso()];
    if (!guard) return [`INSERT INTO support_thread_events(id,thread_id,actor_id,actor_role,event_type,from_status,to_status,assignee_id,cycle_no,metadata,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, params];
    return [`INSERT INTO support_thread_events(id,thread_id,actor_id,actor_role,event_type,from_status,to_status,assignee_id,cycle_no,metadata,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${guard.sql}`, [...params, ...(guard.params || [])]];
  }
  durationStats(values) {
    const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
    if (!clean.length) return { count: 0, averageSeconds: null, medianSeconds: null, p90Seconds: null };
    const pick = (q) => clean[Math.min(clean.length - 1, Math.floor(q * clean.length))];
    return { count: clean.length,
      averageSeconds: Math.round(clean.reduce((a, b) => a + b, 0) / clean.length),
      medianSeconds: Math.round(pick(0.5)), p90Seconds: Math.round(pick(0.9)) };
  }
  secondsBetween(from, to) {
    const a = Date.parse(from || ''); const b = Date.parse(to || '');
    return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 1000 : null;
  }
  teamTaskView(row, now = Date.now()) {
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
  buildTeamMetrics({ threads, events, tasks, days, scope, now = Date.now(), viewerId = null, truncated = {}, periodStart = null }) {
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
      const as = this.secondsBetween(t.created_at, assignAt);
      if (as !== null) assignment.push(as);
      // SLA is per cycle: a reopen starts a fresh 24h clock and needs a
      // fresh staff reply. Closing a cycle with no staff reply is a
      // breach, never a met SLA (anti-gaming: close != solve).
      let cycleStart = t.created_at; let cycleResponseAt = null; let sawResolutionEvent = false;
      const settleCycle = (terminalEvent) => {
        const due = Date.parse(cycleStart) + 24 * 3600 * 1000;
        if (cycleResponseAt) {
          const fr = this.secondsBetween(cycleStart, cycleResponseAt);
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
          const rs = this.secondsBetween(cycleStart, e.created_at);
          if (rs !== null) resolution.push(rs);
          settleCycle(e); cycleResponseAt = null;
        }
        if (e.event_type === 'reopened') { cycleStart = e.created_at; cycleResponseAt = null; }
      }
      if (!evs.length) {
        // Legacy thread without events: fall back to thread timestamps.
        if (SUPPORT_TERMINAL_STATUSES.includes(t.status)) {
          terminalCycles += 1;
          const rs = this.secondsBetween(t.created_at, t.resolved_at || t.closed_at);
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
      const view = this.teamTaskView(task, now);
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
        firstResponse: this.durationStats(firstResponse), assignment: this.durationStats(assignment),
        resolution: this.durationStats(resolution),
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
  // First-use measurement parity: existing rows only, aggregate-only,
  // mature equal-follow-up cohort, cohorts under 5 suppressed, rates
  // under 30 marked not decision-ready, no app-open/step tracking claim.
  onboardingCohort(rows, field, { withMedian = true, followUpDays = null, decisionBlocked = false } = {}) {
    if (rows.length < 5) {
      return { suppressed: true, accounts: null, completed: null, completionRate: null,
        medianSeconds: null, decisionReady: false };
    }
    const completedRows = rows.filter((row) => {
      if (!row[field]) return false;
      if (!followUpDays) return true;
      const elapsed = this.secondsBetween(row.created_at, row[field]);
      return elapsed !== null && elapsed <= followUpDays * 86400;
    });
    const durations = withMedian
      ? completedRows.map((row) => this.secondsBetween(row.created_at, row[field])).filter((v) => v !== null)
      : [];
    return { suppressed: false, accounts: rows.length, completed: completedRows.length,
      completionRate: Math.round((completedRows.length / rows.length) * 1000) / 10,
      decisionReady: !decisionBlocked && rows.length >= 30,
      medianSeconds: withMedian ? this.durationStats(durations).medianSeconds : null };
  }
  async onboardingMetricsFor(days, nowMs = Date.now()) {
    const cap = 20000;
    const cohortStart = new Date(nowMs - days * 2 * 86400000).toISOString();
    const cohortEnd = new Date(nowMs - days * 86400000).toISOString();
    const customerFetched = await this.db.all(`SELECT u.created_at, MIN(o.created_at) first_order_at
      FROM users u LEFT JOIN orders o ON o.customer_id=u.id
      WHERE u.role='customer' AND u.deleted_at IS NULL AND u.created_at>=? AND u.created_at<?
      GROUP BY u.id, u.created_at ORDER BY u.created_at DESC LIMIT ?`, cohortStart, cohortEnd, cap + 1);
    const captainFetched = await this.db.all(`SELECT u.created_at, u.verification_status,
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
      customer: this.onboardingCohort(customers, 'first_order_at', { followUpDays: days, decisionBlocked: truncated }),
      captainFirstOffer: this.onboardingCohort(captains, 'first_offer_at', { followUpDays: days, decisionBlocked: truncated }),
      captainFirstAccepted: this.onboardingCohort(captains, 'first_accepted_at', { followUpDays: days, decisionBlocked: truncated }),
      captainVerified: this.onboardingCohort(
        captains.map((row) => ({ ...row, verified_at: row.verification_status === 'verified' ? row.created_at : null })),
        'verified_at', { withMedian: false, decisionBlocked: truncated }),
    };
  }
  // Retention measurement parity: mature first-event cohorts, equal
  // follow-up, previous-period comparison, aggregate-only, cohorts
  // under 5 suppressed, delta withheld below 30 per cohort, no causal claim.
  retentionCohort(row) {
    const accounts = Number(row?.accounts || 0);
    const returned = Number(row?.returned || 0);
    if (accounts < 5) {
      return { suppressed: true, accounts: null, returned: null, returnRate: null, decisionReady: false };
    }
    return { suppressed: false, accounts, returned, decisionReady: accounts >= 30,
      returnRate: Math.round((returned / accounts) * 1000) / 10 };
  }
  retentionComparison(current, previous) {
    const decisionReady = Boolean(current.decisionReady && previous.decisionReady);
    return { current, previous, decisionReady,
      deltaPercentagePoints: !decisionReady || current.returnRate === null || previous.returnRate === null
        ? null : Math.round((current.returnRate - previous.returnRate) * 10) / 10 };
  }
  async retentionRoleCohort(column, start, end, days) {
    return this.retentionCohort(await this.db.one(`WITH firsts AS (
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
  async retentionCouponCohort(start, end, days) {
    return this.retentionCohort(await this.db.one(`WITH firsts AS (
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
  async retentionMetricsFor(days, nowMs = Date.now()) {
    const dayMs = 86400000;
    const at = (offsetDays) => new Date(nowMs - offsetDays * dayMs).toISOString();
    const currentStart = at(days * 2); const currentEnd = at(days);
    const previousStart = at(days * 3); const previousEnd = currentStart;
    const [customerCurrent, customerPrevious, captainCurrent, captainPrevious,
      couponCurrent, couponPrevious] = await Promise.all([
      this.retentionRoleCohort('customer_id', currentStart, currentEnd, days),
      this.retentionRoleCohort('customer_id', previousStart, previousEnd, days),
      this.retentionRoleCohort('captain_id', currentStart, currentEnd, days),
      this.retentionRoleCohort('captain_id', previousStart, previousEnd, days),
      this.retentionCouponCohort(currentStart, currentEnd, days),
      this.retentionCouponCohort(previousStart, previousEnd, days),
    ]);
    return {
      definition: 'mature_first_event_cohort_equal_follow_up_previous_period_descriptive',
      source: 'existing_completed_order_and_coupon_redemption_rows',
      currentCohortStart: currentStart, currentCohortEnd: currentEnd,
      previousCohortStart: previousStart, previousCohortEnd: previousEnd,
      followUpDays: days, decisionMinimumSample: 30,
      causalClaim: false,
      customer: this.retentionComparison(customerCurrent, customerPrevious),
      captain: this.retentionComparison(captainCurrent, captainPrevious),
      coupon: this.retentionComparison(couponCurrent, couponPrevious),
    };
  }
  async teamMetricsFor(user, days) {
    const now = Date.now();
    const since = new Date(now - days * 86400000).toISOString();
    const manage = await this.hasCap('team.tasks.manage', user) || ['admin', 'developer'].includes(user.role);
    const scope = manage ? 'team' : 'own';
    const threadCap = 5000; const eventCap = 20000; const taskCap = 2000;
    const threadsFetched = manage
      ? await this.db.all('SELECT * FROM support_threads WHERE created_at>=? ORDER BY created_at DESC LIMIT ?', since, threadCap + 1)
      : await this.db.all(`SELECT DISTINCT t.* FROM support_threads t LEFT JOIN support_thread_events e ON e.thread_id=t.id
          WHERE t.created_at>=? AND (t.assigned_to=? OR e.actor_id=? OR e.assignee_id=?) ORDER BY t.created_at DESC LIMIT ?`,
          since, user.id, user.id, user.id, threadCap + 1);
    const threads = threadsFetched.slice(0, threadCap);
    const threadIds = new Set(threads.map((t) => t.id));
    // Events belong to the same created-in-period thread cohort. Fetching
    // by event date alone mixed old threads into reopen/escalation/staff
    // counts while excluding later cycle events of period threads.
    const eventsFetched = manage
      ? await this.db.all(`SELECT e.*, actor.name actor_name, assignee.name assignee_name FROM support_thread_events e
          JOIN support_threads t ON t.id=e.thread_id
          LEFT JOIN users actor ON actor.id=e.actor_id LEFT JOIN users assignee ON assignee.id=e.assignee_id
          WHERE t.created_at>=? ORDER BY e.created_at DESC, e.id DESC LIMIT ?`, since, eventCap + 1)
      : await this.db.all(`SELECT e.*, actor.name actor_name, assignee.name assignee_name FROM support_thread_events e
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
      ? await this.db.all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.created_at>=? OR s.status IN ('running','paused') ORDER BY s.updated_at DESC LIMIT ?`, since, taskCap + 1)
      : await this.db.all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.user_id=? AND (s.created_at>=? OR s.status IN ('running','paused')) ORDER BY s.updated_at DESC LIMIT ?`,
          user.id, since, taskCap + 1);
    const tasks = tasksFetched.slice(0, taskCap);
    return { ...this.buildTeamMetrics({ threads, events, tasks, days, scope, now,
        viewerId: user.id, periodStart: since,
        truncated: { threads: threadsFetched.length > threadCap,
          events: eventsFetched.length > eventCap, tasks: tasksFetched.length > taskCap } }),
      onboarding: manage ? await this.onboardingMetricsFor(days, now) : null,
      retention: manage ? await this.retentionMetricsFor(days, now) : null };
  }
  // captain_net_fare is already fare minus the charged platform fee. The
  // platform_fee and fee_exemption_applied rows are explanatory breakdowns of
  // that same net amount, so counting them in a user balance/statement would
  // deduct (or credit) the fee a second time.
  // Non-money coupon rewards are zero-EGP rows (quantity in metadata);
  // legacy quantity-in-amount rows and their reversals never enter money.
  ledgerBalanceSql() { return `type NOT IN ('platform_fee','fee_exemption_applied','customer_fee','captain_debt_accrued','captain_debt_settlement','coupon_negotiation_points','coupon_fee_exempt_orders','negotiation_points_clawback','negotiation_points_release','negotiation_points_held_offset')
    AND NOT (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
      WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
        AND original.type IN ('platform_fee','fee_exemption_applied','coupon_negotiation_points','coupon_fee_exempt_orders','negotiation_points_clawback','negotiation_points_release','negotiation_points_held_offset')))`; }
  async feeExemptOrdersTotal(user) {
    if (!user) return 0;
    const stamp = nowIso();
    const granted = await this.db.one(`SELECT COALESCE(SUM(orders_remaining),0) total FROM fee_exemptions
      WHERE user_id=? AND kind='orders' AND status='active' AND orders_remaining>0
        AND (starts_at IS NULL OR starts_at<=?) AND (expires_at IS NULL OR expires_at>?)`, user.id, stamp, stamp);
    return Number(user.fee_exempt_orders || 0) + Number(granted?.total || 0);
  }
  async accountingSummary(from = null, to = null, userId = null) {
    // Cairo calendar semantics, Node parity: date-only filters are Cairo
    // days and daily/monthly grouping is Cairo, never UTC substr.
    const range = accountingDateRange(from, to);
    if (range.error === 'invalid') throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (range.error === 'range') throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    const where = ['1=1']; const params = [];
    if (range.fromInstant) { where.push('created_at>=?'); params.push(range.fromInstant); }
    if (range.toExclusive) { where.push('created_at<?'); params.push(range.toExclusive); }
    if (userId) { where.push('user_id=?'); params.push(userId); }
    const w = where.join(' AND ');
    const byType = await this.db.all(`SELECT type, COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} GROUP BY type ORDER BY type`, ...params);
    const get = (types) => byType.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    // Effective totals (Node parity): reversal counts against original type.
    const lw = where.map((clause) => clause.replaceAll('created_at', 'l.created_at').replaceAll('user_id', 'l.user_id')).join(' AND ');
    const [effective, rewardRows, monetaryRow] = await Promise.all([
      this.db.all(`SELECT CASE WHEN l.type='reversal' AND original.id IS NOT NULL THEN original.type ELSE l.type END type,
          COALESCE(SUM(l.amount),0) total
        FROM ledger l LEFT JOIN ledger original
          ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
        WHERE ${lw} GROUP BY 1`, ...params),
      this.db.all(`SELECT l.type, l.amount, l.metadata, original.type original_type,
          original.amount original_amount, original.metadata original_metadata
        FROM ledger l LEFT JOIN ledger original
          ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
        WHERE ${lw} AND (l.type IN ('coupon_negotiation_points','coupon_fee_exempt_orders')
          OR original.type IN ('coupon_negotiation_points','coupon_fee_exempt_orders'))`, ...params),
      this.db.one(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()}`, ...params),
    ]);
    const getEff = (types) => effective.filter((r) => types.includes(r.type)).reduce((a, r) => a + Number(r.total || 0), 0);
    const nonMonetaryCouponRewards = { negotiationPoints: 0, feeExemptOrders: 0 };
    for (const row of rewardRows) {
      const type = row.type === 'reversal' ? row.original_type : row.type;
      const meta = this.parseLedgerMetadata(row.type === 'reversal' ? { metadata: row.original_metadata } : row);
      const quantity = Number(meta.rewardAmount ?? (row.type === 'reversal' ? row.original_amount : row.amount) ?? 0);
      const signed = row.type === 'reversal' ? -quantity : quantity;
      if (type === 'coupon_negotiation_points') nonMonetaryCouponRewards.negotiationPoints += signed;
      if (type === 'coupon_fee_exempt_orders') nonMonetaryCouponRewards.feeExemptOrders += signed;
    }
    const monetaryTotal = Number(monetaryRow?.total || 0);
    // exemptionsGranted follows the same user/date filters as the rest of
    // the summary and counts only grants in force now (Node parity).
    const stamp = nowIso();
    const exWhere = ["status='active'", '(starts_at IS NULL OR starts_at<=?)', '(expires_at IS NULL OR expires_at>?)'];
    const exParams = [stamp, stamp];
    if (userId) { exWhere.push('user_id=?'); exParams.push(userId); }
    if (range.fromInstant) { exWhere.push('created_at>=?'); exParams.push(range.fromInstant); }
    if (range.toExclusive) { exWhere.push('created_at<?'); exParams.push(range.toExclusive); }
    const periodRows = async (kind, cap) => {
      const meta = cairoPeriodBuckets(kind, range, new Date(), cap);
      const cases = meta.buckets.map(() => 'WHEN created_at>=? AND created_at<? THEN ?').join(' ');
      const caseParams = meta.buckets.flatMap((b) => [b.from, b.to, b.period]);
      const rows = await this.db.all(`SELECT period, COUNT(*) c, COALESCE(SUM(amount),0) total FROM (
          SELECT CASE ${cases} END period, amount FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()})
        WHERE period IS NOT NULL GROUP BY period ORDER BY period DESC`, ...caseParams, ...params);
      return { rows, meta };
    };
    const [dailyResult, monthlyResult, balancesFetched, balancesUsersRow, exemptions] = await Promise.all([
      periodRows('daily', 62),
      periodRows('monthly', 24),
      this.db.all(`SELECT user_id, COALESCE(SUM(amount),0) balance, COUNT(*) entries FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()} AND user_id IS NOT NULL GROUP BY user_id ORDER BY ABS(balance) DESC LIMIT 201`, ...params),
      this.db.one(`SELECT COUNT(DISTINCT user_id) c FROM ledger WHERE ${w} AND ${this.ledgerBalanceSql()} AND user_id IS NOT NULL`, ...params),
      this.db.one(`SELECT COUNT(*) c FROM fee_exemptions WHERE ${exWhere.join(' AND ')}`, ...exParams),
    ]);
    const daily = dailyResult.rows; const monthly = monthlyResult.rows;
    const balances = balancesFetched.slice(0, 200);
    const balancesTotalUsers = Number(balancesUsersRow?.c || 0);
    const standardPlatformFees = money(-getEff(['platform_fee']) + getEff(['fee_exemption_applied']));
    const feeExemptionRelief = money(getEff(['fee_exemption_applied']));
    const feeAdjustments = money(getEff(['fee_waiver','fee_reduction','fee_refund','fee_adjustment']));
    const netPlatformFees = money(standardPlatformFees - feeExemptionRelief - feeAdjustments);
    const couponFareCreditGranted = money(getEff(['coupon_fare_credit']));
    const couponFareCreditApplied = money(-getEff(['coupon_fare_credit_applied']));
    const [debtAccruedRow, debtSettledRow] = await Promise.all([
      this.db.one(`SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0) total
        FROM orders WHERE status='completed' AND debt_applied_at IS NOT NULL
        ${userId ? 'AND captain_id=?' : ''}`, ...(userId ? [userId] : [])),
      this.db.one(`SELECT COALESCE(SUM(amount),0) total FROM ledger
        WHERE type='captain_debt_settlement' ${userId ? 'AND user_id=?' : ''}`,
        ...(userId ? [userId] : [])),
    ]);
    const shownTotal = (rows) => money(rows.reduce((a, r) => a + Number(r.total || 0), 0));
    const shownEntries = (rows) => rows.reduce((a, r) => a + Number(r.c || 0), 0);
    const dailyShown = shownTotal(daily); const monthlyShown = shownTotal(monthly);
    const balancesShown = money(balances.reduce((a, r) => a + Number(r.balance || 0), 0));
    return { byType, daily, monthly, balances, unit: 'EGP',
      timezone: 'Africa/Cairo',
      range: { from, to, fromInstant: range.fromInstant, toExclusive: range.toExclusive,
        fromDateOnly: range.fromDateOnly, toDateOnly: range.toDateOnly },
      periodMeta: {
        daily: { cap: dailyResult.meta.cap, totalPeriods: dailyResult.meta.totalPeriods,
          truncated: dailyResult.meta.truncated, shownTotal: dailyShown,
          outsideShownTotal: money(monetaryTotal - dailyShown),
          shownEntries: shownEntries(daily),
          outsideShownEntries: Number(monetaryRow?.c || 0) - shownEntries(daily) },
        monthly: { cap: monthlyResult.meta.cap, totalPeriods: monthlyResult.meta.totalPeriods,
          truncated: monthlyResult.meta.truncated, shownTotal: monthlyShown,
          outsideShownTotal: money(monetaryTotal - monthlyShown),
          shownEntries: shownEntries(monthly),
          outsideShownEntries: Number(monetaryRow?.c || 0) - shownEntries(monthly) },
        balances: { cap: 200, totalUsers: balancesTotalUsers,
          truncated: balancesFetched.length > 200, shownTotal: balancesShown,
          outsideShownTotal: money(monetaryTotal - balancesShown) },
      },
      standardPlatformFees, feeExemptionRelief, feeAdjustments, netPlatformFees,
      platformFees: netPlatformFees,
      customerFees: money(-getEff(['customer_fee'])),
      captainDebtAccrued: money(-getEff(['captain_debt_accrued'])),
      captainDebtSettled: money(getEff(['captain_debt_settlement'])),
      captainDebtOutstanding: money(Math.max(0,
        Number(debtAccruedRow?.total || 0) - Number(debtSettledRow?.total || 0))),
      couponFareCreditGranted, couponFareCreditApplied,
      couponFareCreditLiability: money(couponFareCreditGranted - couponFareCreditApplied),
      fareCredits: couponFareCreditApplied,
      pointPurchases: money(Math.abs(getEff(['negotiation_points_purchase']))),
      pointRefunds: money(Math.abs(getEff(['negotiation_points_refund']))),
      couponCosts: couponFareCreditApplied, nonMonetaryCouponRewards,
      exemptionsGranted: exemptions.c, monetaryLedgerTotal: money(monetaryTotal),
      totalLedger: money(monetaryTotal) };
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
  async platformEconomyReport(monthKey, operatingCostsInput = 0) {
    const range = cairoMonthRange(monthKey);
    if (!range) throw httpError(422, 'الشهر غير صحيح، اكتبه بصيغة 2026-12', 'invalid_economy_month');
    const operatingCosts = money(operatingCostsInput ?? 0);
    if (operatingCosts === null || operatingCosts < 0 || operatingCosts > 10000000)
      throw httpError(422, 'تكاليف التشغيل غير صحيحة', 'invalid_operating_costs');
    const { from, to } = range;
    const orders = await this.db.one(`SELECT COUNT(*) completed,
        COALESCE(SUM(final_fare),0) gross_fares,
        COALESCE(SUM(COALESCE(standard_platform_fee,0)),0) standard_fees,
        COALESCE(SUM(COALESCE(platform_fee,0)),0) collected_fees,
        COALESCE(SUM(COALESCE(fare_credit_applied,0)),0) fare_credit_applied,
        SUM(CASE WHEN standard_platform_fee IS NULL THEN 1 ELSE 0 END) missing_standard
      FROM orders WHERE status='completed' AND completed_at>=? AND completed_at<?`, from, to);
    const waivedRows = await this.db.all(`SELECT u.source, u.kind, COUNT(*) uses,
        COALESCE(SUM(u.standard_fee-u.charged_fee),0) waived
      FROM fee_exemption_uses u JOIN orders o ON o.id=u.order_id
      WHERE o.status='completed' AND o.completed_at>=? AND o.completed_at<?
      GROUP BY u.source, u.kind ORDER BY u.source, u.kind`, from, to);
    const waivedBySource = waivedRows.map((r) => ({
      source: r.source, kind: r.kind, uses: Number(r.uses), waived: money(r.waived),
    }));
    const waivedExplained = money(waivedBySource.reduce((a, r) => a + r.waived, 0));
    const effective = await this.db.all(`SELECT CASE WHEN l.type='reversal' AND original.id IS NOT NULL THEN original.type ELSE l.type END type,
        COALESCE(SUM(l.amount),0) total, COUNT(*) entries
      FROM ledger l LEFT JOIN ledger original
        ON l.type='reversal' AND original.reference=json_extract(l.metadata,'$.reversesReference')
      WHERE l.created_at>=? AND l.created_at<? GROUP BY 1`, from, to);
    const getEff = (types) => effective.filter((r) => types.includes(r.type))
      .reduce((a, r) => a + Number(r.total || 0), 0);
    const quantityRows = await this.db.all(`SELECT l.type, l.amount, l.metadata, original.type original_type,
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
      const meta = this.parseLedgerMetadata(row.type === 'reversal' ? { metadata: row.original_metadata } : row);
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
    const redemptions = await this.db.all(`SELECT reward_type, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM coupon_redemptions WHERE created_at>=? AND created_at<? GROUP BY reward_type`, from, to);
    const referral = await this.db.one(`SELECT
        SUM(CASE WHEN status='granted' AND granted_at>=? AND granted_at<? THEN 1 ELSE 0 END) granted_rewards,
        COALESCE(SUM(CASE WHEN status='granted' AND granted_at>=? AND granted_at<? THEN exempt_orders ELSE 0 END),0) exempt_per_side,
        SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending_rewards,
        COALESCE(SUM(CASE WHEN status='pending' THEN exempt_orders ELSE 0 END),0) pending_exempt_per_side
      FROM referral_rewards`, from, to, from, to);
    // Outstanding reward liability at report time (not month-scoped):
    // exempt orders already credited but unspent (counter + active grant
    // remainders), referral exempt orders still pending grant, and fare
    // credit balances. Without this the forgone-fee commitment is invisible.
    const outstandingBalances = await this.db.one(`SELECT
        COALESCE(SUM(fee_exempt_orders),0) counter_exempt,
        COALESCE(SUM(fare_credit_balance),0) fare_credit
      FROM users WHERE deleted_at IS NULL`);
    const outstandingGrants = await this.db.one(`SELECT COALESCE(SUM(orders_remaining),0) grant_exempt
      FROM fee_exemptions WHERE kind='orders' AND status='active'`);
    const standardFees = money(orders.standard_fees);
    const collectedFees = money(orders.collected_fees);
    const waivedFees = money(standardFees - collectedFees);
    const feeAdjustments = money(getEff(['fee_waiver', 'fee_reduction', 'fee_refund', 'fee_adjustment']));
    const netCollectedFees = money(collectedFees - feeAdjustments);
    const pointPurchaseRevenue = money(Math.abs(getEff(['negotiation_points_purchase'])));
    const pointRefundAmount = money(Math.abs(getEff(['negotiation_points_refund'])));
    const fareCreditGranted = money(getEff(['coupon_fare_credit']));
    const fareCreditAppliedLedger = money(-getEff(['coupon_fare_credit_applied']));
    const revenue = money(netCollectedFees + pointPurchaseRevenue - pointRefundAmount);
    const directCosts = money(fareCreditAppliedLedger + operatingCosts);
    const check = (name, expected, actual) => {
      const difference = money(actual - expected);
      return { name, expected: money(expected), actual: money(actual),
        difference, ok: difference === 0 };
    };
    const checks = [
      check('standard_equals_collected_plus_waived_explained', standardFees,
        money(collectedFees + waivedExplained)),
      check('ledger_platform_fee_equals_collected', collectedFees,
        money(-getEff(['platform_fee']))),
      check('ledger_exemption_relief_equals_waived_explained', waivedExplained,
        money(getEff(['fee_exemption_applied']))),
      check('ledger_captain_net_equals_gross_minus_collected',
        money(orders.gross_fares - collectedFees),
        money(getEff(['captain_net_fare']))),
      check('ledger_fare_credit_equals_orders_applied',
        money(orders.fare_credit_applied), fareCreditAppliedLedger),
    ];
    const discrepancies = checks.filter((c) => !c.ok)
      .map((c) => ({ code: c.name, difference: c.difference }));
    if (Number(orders.missing_standard || 0) > 0)
      discrepancies.push({ code: 'completed_orders_missing_standard_fee',
        count: Number(orders.missing_standard) });
    return {
      month: range.month, timezone: range.timezone, from, to, unit: 'EGP',
      orders: { completed: Number(orders.completed), grossFares: money(orders.gross_fares),
        missingStandardFee: Number(orders.missing_standard || 0) },
      fees: { standard: standardFees, collected: collectedFees, waived: waivedFees,
        waivedExplained, waivedBySource, adjustments: feeAdjustments, netCollected: netCollectedFees },
      points: { purchasedPoints: quantities.purchasedPoints, purchaseRevenue: pointPurchaseRevenue,
        refundedPoints: quantities.refundedPoints, refundAmount: pointRefundAmount,
        clawedPoints: quantities.clawedPoints, releasedPoints: quantities.releasedPoints,
        heldOffsetPoints: quantities.heldOffsetPoints,
        netRevenue: money(pointPurchaseRevenue - pointRefundAmount) },
      coupons: { fareCreditGranted, fareCreditApplied: fareCreditAppliedLedger,
        fareCreditNetGrantedMinusApplied: money(fareCreditGranted - fareCreditAppliedLedger),
        negotiationPointsGranted: quantities.couponPoints,
        feeExemptOrdersGranted: quantities.couponExemptOrders,
        redemptions: redemptions.map((r) => ({ rewardType: r.reward_type,
          count: Number(r.c), total: money(r.total) })) },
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
        fareCreditBalance: money(outstandingBalances.fare_credit),
      },
      costs: { operatingCosts },
      contribution: { revenue, directCosts, contribution: money(revenue - directCosts),
        waivedForgoneRevenue: waivedFees },
      reconciliation: { balanced: discrepancies.length === 0, checks, discrepancies },
    };
  }

  parseLedgerMetadata(row) { try { return JSON.parse(row?.metadata || '{}') || {}; } catch { return {}; } }
  async accountingFilters(url) {
    const filters = { userId: url.searchParams.get('userId') || null, type: url.searchParams.get('type') || null,
      from: url.searchParams.get('from') || null, to: url.searchParams.get('to') || null };
    filters.range = accountingDateRange(filters.from, filters.to);
    if (filters.range.error === 'invalid')
      throw httpError(422, 'تاريخ التصفية غير صحيح', 'invalid_accounting_date');
    if (filters.range.error === 'range')
      throw httpError(422, 'نطاق تاريخ المحاسبة غير صحيح', 'invalid_accounting_date_range');
    if (filters.userId && !(await this.db.one('SELECT id FROM users WHERE id=?', filters.userId)))
      throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
    return filters;
  }
  async accountingLedgerPage(url, { defaultLimit = 500, maxLimit = 500 } = {}) {
    const filters = await this.accountingFilters(url);
    const { limit, cursor } = pageParams(url, { defaultLimit, maxLimit });
    const where = ['1=1']; const params = [];
    if (filters.userId) { where.push('user_id=?'); params.push(filters.userId); }
    if (filters.type) { where.push('type=?'); params.push(filters.type); }
    if (filters.range.fromInstant) { where.push('created_at>=?'); params.push(filters.range.fromInstant); }
    if (filters.range.toExclusive) { where.push('created_at<?'); params.push(filters.range.toExclusive); }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const fetched = await this.db.all(`SELECT * FROM ledger WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(fetched, limit, (row) => [row.created_at, row.id]);
    return { filters, rows: page, pagination: { ...pagination, rowCount: page.length,
      isComplete: !pagination.hasMore, cursor: url.searchParams.get('cursor') || null } };
  }
  async accountingLegacyReport() {
    const stamp = nowIso();
    const [possibleDoubleExemptions, orphanUser, orphanOrder, unrelated, reversals, informational] = await Promise.all([
      this.db.all(`SELECT u.id user_id, u.fee_exempt_orders counter_orders,
          COALESCE(SUM(f.orders_remaining),0) active_grant_orders, COUNT(f.id) active_grants
        FROM users u JOIN fee_exemptions f ON f.user_id=u.id AND f.kind='orders' AND f.status='active'
          AND f.orders_remaining>0 AND (f.starts_at IS NULL OR f.starts_at<=?) AND (f.expires_at IS NULL OR f.expires_at>?)
        WHERE u.fee_exempt_orders>0 GROUP BY u.id,u.fee_exempt_orders ORDER BY u.id LIMIT 501`, stamp, stamp),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        LEFT JOIN users u ON u.id=l.user_id WHERE l.user_id IS NOT NULL AND u.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        LEFT JOIN orders o ON o.id=l.order_id WHERE l.order_id IS NOT NULL AND o.id IS NULL ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all(`SELECT l.id,l.user_id,l.order_id,l.type,l.amount,l.reference,l.created_at FROM ledger l
        JOIN orders o ON o.id=l.order_id WHERE l.user_id IS NOT NULL AND l.user_id<>o.customer_id
          AND (o.captain_id IS NULL OR l.user_id<>o.captain_id) ORDER BY l.created_at DESC,l.id DESC LIMIT 501`),
      this.db.all("SELECT * FROM ledger WHERE type='reversal' ORDER BY created_at DESC,id DESC LIMIT 5001"),
      this.db.one(`SELECT COUNT(*) entries, COALESCE(SUM(amount),0) total FROM ledger WHERE type IN ('platform_fee','fee_exemption_applied')`),
    ]);
    const reversalIssues = []; const seenOriginals = new Map();
    for (const row of reversals) {
      const meta = this.parseLedgerMetadata(row); const originalReference = meta.reversesReference || null;
      const original = originalReference ? await this.db.one('SELECT * FROM ledger WHERE reference=?', originalReference) : null;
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
        if (['platform_fee','fee_exemption_applied'].includes(original.type)) issues.push('reverses_informational_entry');
      }
      if (issues.length) reversalIssues.push({ id: row.id, reference: row.reference, reversesReference: originalReference, issues });
    }

    // Data-quality reconciliation (read-only): ledger vs orders/wallets,
    // orphans, duplicates, NULL/invalid money, cancelled-order money and
    // reversal netting. Every gap is a named count + capped sample; no
    // balance is repaired here and no settlement is performed.
    const effOrderSum = (type) => `COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.order_id=o.id
      AND (l.type='${type}' OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger orig
        WHERE orig.reference=json_extract(l.metadata,'$.reversesReference') AND orig.type='${type}')))),0)`;
    const duplicateReferences = await this.db.all(`SELECT reference, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM ledger GROUP BY reference HAVING c>1 ORDER BY c DESC, reference LIMIT 501`);
    const duplicateOrderEntries = await this.db.all(`SELECT order_id, type, COUNT(*) c, COALESCE(SUM(amount),0) total
      FROM ledger WHERE order_id IS NOT NULL
        AND type IN ('captain_net_fare','platform_fee','fee_exemption_applied','coupon_fare_credit_applied')
      GROUP BY order_id, type HAVING c>1 ORDER BY c DESC, order_id LIMIT 501`);
    const invalidMoney = await this.db.one(`SELECT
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
    const invalidLedgerRows = await this.db.all(`SELECT id,user_id,order_id,type,amount,reference,created_at
      FROM ledger WHERE amount IS NULL OR typeof(amount) NOT IN ('integer','real')
      ORDER BY created_at DESC,id DESC LIMIT 501`);
    const orderLedgerMismatch = await this.db.all(`SELECT * FROM (
        SELECT o.id order_id, o.final_fare, o.platform_fee, o.fare_credit_applied,
          ${effOrderSum('captain_net_fare')} net_ledger,
          ${effOrderSum('platform_fee')} fee_ledger,
          ${effOrderSum('coupon_fare_credit_applied')} credit_ledger
        FROM orders o WHERE o.status='completed')
      WHERE ABS(net_ledger-(final_fare-platform_fee))>0.005
        OR ABS(fee_ledger+platform_fee)>0.005
        OR ABS(credit_ledger+fare_credit_applied)>0.005
      ORDER BY order_id LIMIT 501`);
    const cancelledWithMoney = await this.db.all(`SELECT * FROM (
        SELECT o.id order_id,
          ${effOrderSum('captain_net_fare')} net_ledger,
          ${effOrderSum('platform_fee')} fee_ledger,
          ${effOrderSum('coupon_fare_credit_applied')} credit_ledger
        FROM orders o WHERE o.status='cancelled')
      WHERE ABS(net_ledger)>0.005 OR ABS(fee_ledger)>0.005 OR ABS(credit_ledger)>0.005
      ORDER BY order_id LIMIT 501`);
    const fareCreditMismatch = await this.db.all(`SELECT * FROM (
        SELECT u.id user_id, u.fare_credit_balance balance,
          COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.user_id=u.id
            AND (l.type IN ('coupon_fare_credit','coupon_fare_credit_applied')
              OR (l.type='reversal' AND EXISTS (SELECT 1 FROM ledger orig
                WHERE orig.reference=json_extract(l.metadata,'$.reversesReference')
                  AND orig.type IN ('coupon_fare_credit','coupon_fare_credit_applied'))))),0) ledger_balance
        FROM users u)
      WHERE ABS(balance-ledger_balance)>0.005 ORDER BY user_id LIMIT 501`);
    const pointWalletMismatch = await this.db.all(`SELECT * FROM (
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
    const missingPointWallets = await this.db.all(`SELECT DISTINCT l.user_id FROM ledger l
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
  async validateAccountingSettlement(actor, body, rawAmount) {
    const types = ['adjustment_credit','adjustment_debit','fee_waiver','fee_reduction','fee_refund','fee_adjustment','reversal'];
    const type = body.type === undefined || body.type === null || body.type === '' ? 'adjustment_credit' : body.type;
    if (!types.includes(type)) throw httpError(422, 'نوع التسوية غير صحيح', 'invalid_accounting_type');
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
      original = reversesEntryId ? await this.db.one('SELECT * FROM ledger WHERE id=?', reversesEntryId)
        : await this.db.one('SELECT * FROM ledger WHERE reference=?', reversesReference);
      if (!original) throw httpError(404, 'القيد الأصلي غير موجود', 'reversal_original_not_found');
      if (reversesReference && original.reference !== reversesReference)
        throw httpError(409, 'مرجع القيد الأصلي لا يطابق القيد المحدد', 'reversal_original_mismatch');
      reversesReference = original.reference;
      if (original.type === 'reversal') throw httpError(409, 'لا يمكن عكس قيد عكس', 'reversal_of_reversal_forbidden');
      if (['platform_fee','fee_exemption_applied'].includes(original.type))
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
      amount = money(-Number(original.amount));
      const priorRows = await this.db.all("SELECT * FROM ledger WHERE type='reversal'");
      const prior = priorRows.find((row) => this.parseLedgerMetadata(row).reversesReference === reversesReference);
      if (prior) return { type, userId, orderId, amount, original, reversesReference,
        priorReversal: prior, priorIdempotencyKey: this.parseLedgerMetadata(prior).idempotencyKey || null, priorIdempotencyKeyHash: this.parseLedgerMetadata(prior).idempotencyKeyHash || null };
    } else {
      if (amount === null || amount === undefined || !(amount > 0))
        throw httpError(422, 'مبلغ التسوية يجب أن يكون أكبر من صفر', 'invalid_accounting_amount');
      amount = type === 'adjustment_debit' ? -Math.abs(amount) : Math.abs(amount);
    }
    let target = null; let order = null;
    if (userId) {
      target = await this.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'الحساب غير موجود', 'accounting_user_not_found');
      if (target.status === 'deleted') throw httpError(409, 'لا يمكن تسوية حساب محذوف', 'accounting_user_deleted');
    }
    if (orderId) {
      order = await this.db.one('SELECT * FROM orders WHERE id=?', orderId);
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
      const priorRelief = await this.feeReliefTotal(order.id);
      const originalFee = money(order.standard_platform_fee ?? (Number(order.platform_fee) + priorRelief));
      if (amount > Number(order.platform_fee) + 0.001 || priorRelief + amount > originalFee + 0.001)
        throw httpError(409, 'مبلغ تسوية الرسوم أكبر من الرسوم المحصلة المتبقية على الطلب', 'accounting_fee_exceeds_charged_fee');
      feeSettlement = { currentFee: money(order.platform_fee),
        expectedFee: money(Number(order.platform_fee) - amount), originalFee, priorRelief };
    }
    // M-05: reversal must carry its operational counterpart atomically, or
    // be refused toward its dedicated flow (point-purchase refund, fee
    // adjustment). Ledger-only reversal of captain_net_fare / purchases /
    // grants would desync orders, wallets and earnings.
    let reversalEffect = null;
    if (type === 'reversal') {
      const meta = this.parseLedgerMetadata(original);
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
        const cap = money(order.standard_platform_fee
          ?? (Number(order.platform_fee) + await this.feeReliefTotal(order.id)));
        if (Number(order.platform_fee) + Number(original.amount) > cap + 0.001)
          throw httpError(409, 'عكس تخفيض الرسوم هيتجاوز الرسوم الأصلية للطلب', 'reversal_fee_exceeds_standard_fee');
        reversalEffect = { kind: 'restore_fee', quantity: Number(original.amount), unit: 'EGP',
          currentFee: money(order.platform_fee),
          expectedFee: money(Number(order.platform_fee) + Number(original.amount)) };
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
        const wallet = await this.db.one('SELECT balance FROM point_wallets WHERE captain_id=?', userId);
        if (!wallet || Number(wallet.balance) < quantity)
          throw httpError(409, 'نقاط الكوبون اتصرفت جزئيًا أو كليًا، فمش ممكن عكس منحها كاملًا', 'reversal_balance_insufficient');
        reversalEffect = { kind: 'debit_points', quantity, unit: 'negotiation_points' };
      } else if (original.type === 'coupon_fee_exempt_orders') {
        if (!target || Number(target.fee_exempt_orders || 0) < quantity)
          throw httpError(409, 'طلبات الإعفاء اتصرفت جزئيًا أو كليًا، فمش ممكن عكس منحها كاملًا', 'reversal_balance_insufficient');
        reversalEffect = { kind: 'debit_exempt_orders', quantity, unit: 'fee_exempt_orders' };
      } else unsupported();
    }
    this.assertNotSelfDealing(actor, userId, order);
    if (type !== 'reversal' && Math.abs(amount) > FINANCIAL_SINGLE_ACTOR_CAP_EGP)
      throw httpError(422, `تسوية المسؤول الواحد بحد أقصى ${FINANCIAL_SINGLE_ACTOR_CAP_EGP} جنيه؛ الأكبر يحتاج تقسيمًا معتمدًا من مسؤول آخر`, 'financial_single_actor_cap');
    return { type, userId, orderId, orderStatus: order?.status || null, amount, original, reversesReference,
      priorReversal: null, feeSettlement, reversalEffect };
  }
  accountingIdempotencyMatches(existing, plan, key, reason, keyHash = null) {
    const meta = this.parseLedgerMetadata(existing);
    return existing.type === plan.type && Math.abs(Number(existing.amount) - Number(plan.amount)) <= 0.005
      && (existing.user_id || null) === (plan.userId || null) && (existing.order_id || null) === (plan.orderId || null)
      && meta.reason === sanitizeMetadata({ reason }).reason && (meta.idempotencyKey === key || (keyHash && meta.idempotencyKeyHash === keyHash) || (keyHash && existing.reference === `accounting_adjustment:${keyHash}`) || existing.reference === `accounting_adjustment:${key}`)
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
  feeAdjustmentIdempotencyMatches(existing, op) {
    const meta = this.parseLedgerMetadata(existing);
    const normNote = (v) => { const text = String(v || '').trim(); return text || null; };
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Math.abs(Number(a) - Number(b)) <= 0.005);
    if ((existing.order_id || null) !== op.orderId || existing.type !== op.type) return false;
    const cleanOp = sanitizeMetadata({ reason: op.reason, managerNote: op.managerNote });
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
      return Math.abs(amount - money(base * Number(op.percent || 0) / 100)) <= 0.005;
    }
    if (op.mode === 'reduce' || op.mode === 'fixed') {
      // Landed amount was min(amountInput, fee then); a larger input only
      // matches when the fee itself capped it.
      if (Number(op.amount) < amount - 0.005) return false;
      return Number(op.amount) <= amount + 0.005 || Number(meta.currentFee) <= amount + 0.005;
    }
    return true; // waive/refund: mode+order+reason+note+executor is the operation
  }
  assertFeeAdjustmentIdempotency(existing, op) {
    if (existing && !this.feeAdjustmentIdempotencyMatches(existing, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لتعديل رسوم مختلف', 'idempotency_conflict');
    return Boolean(existing);
  }
  // Fee-exemption grant idempotency (Node parity): the key is bound to the
  // exact grant operation (user, kind, amount/orders inputs, starts/expires,
  // reason). The input fingerprint lives in the grant ledger metadata;
  // grants made before it existed are matched from the stored row itself.
  // Reusing the key for a different grant is a 409, never a false duplicate.
  feeExemptionDate(value) {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    if (!text) return null;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
  }
  feeExemptionOperation(body, kind, reason) {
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
      startsAt: this.feeExemptionDate(body.startsAt), expiresAt: this.feeExemptionDate(body.expiresAt),
    };
  }
  feeExemptionIdempotencyMatches(existing, ledgerRow, op) {
    const numEq = (a, b) => (a == null && b == null)
      || (a != null && b != null && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
        && Math.abs(Number(a) - Number(b)) <= 0.005);
    if (!existing || existing.user_id !== op.userId || existing.kind !== op.kind
      || !numEq(existing.amount, op.amount) || Number(existing.orders_total) !== op.orders
      || this.feeExemptionDate(existing.starts_at) !== op.startsAt
      || this.feeExemptionDate(existing.expires_at) !== op.expiresAt
      || existing.reason !== op.reason) return false;
    const meta = this.parseLedgerMetadata(ledgerRow);
    if (meta.operation !== 'fee_exemption_grant') return true; // legacy grant
    return meta.userId === op.userId && meta.kind === op.kind
      && numEq(meta.amountInput ?? null, op.amountInput)
      && numEq(meta.ordersInput ?? null, op.ordersInput)
      && this.feeExemptionDate(meta.startsAt) === op.startsAt
      && this.feeExemptionDate(meta.expiresAt) === op.expiresAt
      && meta.reason === sanitizeMetadata({ reason: op.reason }).reason;
  }
  async assertFeeExemptionIdempotency(existing, op) {
    if (!existing) return false;
    const ledgerRow = await this.db.one('SELECT * FROM ledger WHERE reference=?', `fee_exemption:${existing.id}`);
    if (!this.feeExemptionIdempotencyMatches(existing, ledgerRow, op))
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    return true;
  }
  async issueSession(user) {
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const refreshToken = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const createdAt = nowIso();
    const absolute = Date.parse(createdAt) + SESSION_ABSOLUTE_MS;
    const tokenHash = await sha256Hex(token);
    await this.db.batch([
      [`INSERT INTO sessions(token_hash,user_id,expires_at,created_at,active_role,last_seen_at,refresh_hash,prev_refresh_hash,refresh_expires_at,device_label,session_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [tokenHash, user.id,
        new Date(Math.min(Date.now() + ACCESS_TOKEN_MS, absolute)).toISOString(), createdAt, user.role, nowIso(),
        await sha256Hex(refreshToken), null, new Date(absolute).toISOString(),
        String(this.request.headers.get('x-device-label') || this.request.headers.get('user-agent') || 'جهاز').slice(0, 120),
        bytesToHex(crypto.getRandomValues(new Uint8Array(16)))]],
      // C-20 session cap (Node parity): prune oldest beyond the cap in
      // the same batch; the just-issued session is never pruned.
      [`DELETE FROM sessions WHERE user_id=? AND token_hash<>? AND token_hash IN (
          SELECT token_hash FROM sessions WHERE user_id=?
          ORDER BY COALESCE(last_seen_at,created_at) DESC, created_at DESC, token_hash DESC
          LIMIT -1 OFFSET ?)`, [user.id, tokenHash, user.id, MAX_SESSIONS_PER_USER - 1]],
    ]);
    return { token, refreshToken };
  }
  // Atomic compare-and-swap rotation of one device session (Node parity):
  // a single conditional UPDATE, so concurrent refresh/role-switch cannot
  // fork the session. The loser gets a retryable 409 and stays signed in.
  async rotateSession(user, existing) {
    if (!existing) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const refreshToken = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const absolute = Date.parse(existing.created_at) + SESSION_ABSOLUTE_MS;
    const changed = await this.db.run(`UPDATE sessions SET token_hash=?, refresh_hash=?, prev_refresh_hash=refresh_hash,
        session_id=COALESCE(session_id, substr(token_hash,1,32)),
        expires_at=?, last_seen_at=?, active_role=?, refresh_expires_at=?
      WHERE token_hash=? AND refresh_hash IS ? AND user_id=?`,
      await sha256Hex(token), await sha256Hex(refreshToken),
      new Date(Math.min(Date.now() + ACCESS_TOKEN_MS, absolute)).toISOString(), nowIso(), user.role,
      new Date(absolute).toISOString(), existing.token_hash, existing.refresh_hash || null, user.id);
    if (!changesOf(changed)) throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
    return { token, refreshToken };
  }
  requireRole(roles) {
    if (!this.user) throw httpError(401, 'سجّل الدخول أولًا', 'authentication_required');
    if (!roles.includes(this.user.role)) throw httpError(403, 'ليس لديك صلاحية لهذا الإجراء', 'role_forbidden');
    if (this.user.status !== 'active') throw httpError(403, 'الحساب موقوف', 'account_suspended');
  }
  // C-08/C-20 step-up (Node parity): phone change, export and account
  // deletion need a session created within STEP_UP_MAX_AGE_MS, the account
  // password (body.password / x-current-password), or a Google ID token
  // (body.idToken / x-google-id-token) belonging to this account with an
  // equally recent auth_time. A long-lived session alone is not enough.
  async requireStepUp(body = {}) {
    const user = this.user;
    const sessionAge = Date.now() - Date.parse(user.sessionCreatedAt || '');
    if (Number.isFinite(sessionAge) && sessionAge >= 0 && sessionAge <= STEP_UP_MAX_AGE_MS) return 'recent_session';
    const password = body.password || this.request.headers.get('x-current-password') || '';
    const idToken = body.idToken || this.request.headers.get('x-google-id-token') || '';
    if (password || idToken) await rateLimit(this, this.request, 'step-up', user.id);
    if (password && await verifyPassword(password, user.password_hash)) return 'password';
    if (idToken) {
      let identity = null;
      try {
        identity = await verifyFirebaseGoogleIdToken(idToken, {
          projectId: this.env.FIREBASE_PROJECT_ID || 'captain-ingobia',
          jwks: this.env.FIREBASE_JWKS || null,
          fetchImpl: this.env.FIREBASE_JWKS_FETCH || undefined,
        });
      } catch { identity = null; }
      const authAgeMs = identity && Number.isFinite(identity.authTime)
        ? Date.now() - identity.authTime * 1000 : Infinity;
      const linked = identity && await this.db.one(
        'SELECT user_id FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      const belongs = identity && ((linked && linked.user_id === user.id)
        || (user.email && identity.email === user.email.toLowerCase()));
      if (belongs && authAgeMs >= 0 && authAgeMs <= STEP_UP_MAX_AGE_MS) return 'google_recent';
    }
    throw httpError(401, 'لحماية حسابك، سجّل الدخول من جديد أو أكّد كلمة المرور قبل هذا الإجراء', 'step_up_required');
  }
  // C-20 anti-abuse identity hashes (Node parity).
  async deletedIdentityHash(kind, value) {
    const pepper = this.env.DELETED_IDENTITY_PEPPER || this.env.SESSION_SECRET
      || this.env.PHONE_VERIFICATION_PEPPER || '';
    return sha256Hex(`deleted-identity:${pepper}:${kind}:${value}`);
  }
  async assertIdentityNotRestricted(kind, value) {
    if (!value) return;
    const row = await this.db.one(
      'SELECT restricted_until FROM deleted_identity_hashes WHERE identity_hash=?',
      await this.deletedIdentityHash(kind, value));
    if (row && (!row.restricted_until || Date.parse(row.restricted_until) > Date.now())) {
      throw httpError(403, 'لا يمكن استخدام هذه البيانات لحساب جديد الآن؛ تواصل مع خدمة العملاء للمراجعة',
        'account_reregistration_review');
    }
  }
  // C-08 atomic canonical-phone guard for UPDATEs (Node parity): NOT
  // EXISTS over every legacy spelling inside the same statement.
  phoneUniquenessGuard(phone, exceptUserId) {
    const variants = accountPhoneVariants(phone);
    return {
      sql: ` AND NOT EXISTS (SELECT 1 FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?)`,
      params: [...variants, exceptUserId],
    };
  }
  async getOrder(orderId) {
    const order = await this.db.one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order) throw httpError(404, 'الطلب غير موجود', 'order_not_found');
    return order;
  }
  async setOrderStatus(order, status, actorId, metadata = {}) {
    await this.db.run('UPDATE orders SET status=?, updated_at=? WHERE id=?', status, nowIso(), order.id);
    await this.audit(actorId, 'order', order.id, `status:${order.status}->${status}`, metadata);
    return this.getOrder(order.id);
  }
  isProductionEnv() {
    // The Worker is the production API: an unset ENVIRONMENT is production.
    // Only an explicit development/dev/test/local value enables fallbacks.
    return !['development','dev','test','local'].includes(String(this.env.ENVIRONMENT || 'production').toLowerCase());
  }
  deliveryCodeSecret() {
    return this.isProductionEnv()
      ? String(this.env.DELIVERY_CODE_SECRET || '')
      : String(this.env.DELIVERY_CODE_SECRET || this.env.SESSION_SECRET || '');
  }
  deliveryCodeConfigured() { return !this.isProductionEnv() || this.deliveryCodeSecret().length >= 16; }
  requireDeliveryCodeSecret() {
    if (this.deliveryCodeConfigured()) return;
    const error = httpError(503, 'إعداد كود التسليم غير مكتمل في الإنتاج: عيّن DELIVERY_CODE_SECRET بقيمة قوية لا تقل عن 16 حرفًا في مخزن الأسرار.', 'delivery_code_secret_not_configured');
    error.config = 'DELIVERY_CODE_SECRET';
    throw error;
  }
  async deliveryCodeHash(orderId, salt, code, algo) {
    if (algo === 'hmac-sha256') {
      const key = await crypto.subtle.importKey('raw', encoder.encode(this.deliveryCodeSecret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return bytesToHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${orderId}:${salt}:${code}`)));
    }
    const key = await crypto.subtle.importKey('raw', encoder.encode(String(code)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(`${orderId}:${salt}`), iterations: 100_000 }, key, 256);
    return bytesToHex(bits);
  }
  async deliveryCodeKey() {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(this.deliveryCodeSecret()));
    return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async encryptDeliveryCode(code) {
    if (!this.deliveryCodeSecret()) return null;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.deliveryCodeKey(), encoder.encode(String(code)));
    return `${base64Url(iv)}.${base64Url(data)}`;
  }
  async decryptDeliveryCode(ciphertext) {
    if (!this.deliveryCodeSecret() || !ciphertext) return null;
    try {
      const [iv, data] = String(ciphertext).split('.').map(base64UrlToBytes);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await this.deliveryCodeKey(), data);
      return new TextDecoder().decode(plain);
    } catch { return null; }
  }
  async latestDeliveryCode(orderId) {
    return this.db.one('SELECT * FROM delivery_confirmation_codes WHERE order_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1', orderId);
  }
  async expireDeliveryCode(row) {
    if (row && row.status === 'active' && Date.parse(row.expires_at) <= Date.now()) {
      await this.db.run("UPDATE delivery_confirmation_codes SET status='expired', updated_at=? WHERE id=? AND status='active'", nowIso(), row.id);
      return { ...row, status: 'expired' };
    }
    return row;
  }
  async deliveryConfirmationView(order, viewer, prefetchedRow = undefined, canViewOrders = false) {
    if (!viewer || (viewer.id !== order.customer_id && viewer.id !== order.captain_id && !canViewOrders)) return null;
    // Read path: expiry is computed for display, never written here.
    const stored = prefetchedRow === undefined ? await this.latestDeliveryCode(order.id) : prefetchedRow;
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
  async createDeliveryCode(order, actorId, reason) {
    this.requireDeliveryCodeSecret();
    const random = crypto.getRandomValues(new Uint32Array(1))[0] % 10000;
    const code = String(random).padStart(4, '0');
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const algo = this.deliveryCodeSecret() ? 'hmac-sha256' : 'pbkdf2-sha256';
    const stamp = nowIso(); const rowId = newId('dcc');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    // Guarded by the order still being delivered with the same parties
    // (M-09): a renew/display racing completion, dispute or cancel
    // changes 0 rows instead of minting a live code on a closed order.
    const guard = "EXISTS (SELECT 1 FROM orders WHERE id=? AND status='delivered' AND customer_id=? AND captain_id IS ?)";
    const guardParams = [order.id, order.customer_id, order.captain_id || null];
    const results = await this.db.batch([
      [`UPDATE delivery_confirmation_codes SET status='superseded', updated_at=?
        WHERE order_id=? AND status IN ('active','locked','frozen','expired') AND ${guard}`,
        [stamp, order.id, ...guardParams]],
      [`INSERT INTO delivery_confirmation_codes
        (id,order_id,customer_id,captain_id,code_hash,code_salt,hash_algo,code_ciphertext,status,attempts,max_attempts,expires_at,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,'active',0,5,?,?,? WHERE ${guard}`,
        [rowId, order.id, order.customer_id, order.captain_id,
          await this.deliveryCodeHash(order.id, salt, code, algo), salt, algo,
          await this.encryptDeliveryCode(code), expiresAt, stamp, stamp, ...guardParams]],
    ]);
    if (!changesOf(results?.[1]))
      throw httpError(409, 'كود التأكيد بيظهر بعد الوصول؛ حدّث الطلب وجرّب تاني', 'order_status_changed');
    await this.audit(actorId, 'order', order.id, 'delivery_code_created', { reason, expiresInMinutes: 30 });
    return { code, row: await this.db.one('SELECT * FROM delivery_confirmation_codes WHERE id=?', rowId) };
  }
  async freezeDeliveryCode(orderId, actorId, reason) {
    const changed = await this.db.run("UPDATE delivery_confirmation_codes SET status='frozen', updated_at=? WHERE order_id=? AND status IN ('active','locked')", nowIso(), orderId);
    if (changesOf(changed)) await this.audit(actorId, 'order', orderId, 'delivery_code_frozen', { reason });
    return changesOf(changed);
  }
  async repairCompletedOrderFinancials(order, actorId) {
    // Legacy/partial completions (pre-atomic-batch) can be completed with no
    // ledger. Repair from TRUSTED stored sources only: the acceptance
    // snapshot (standard_platform_fee), the stored charged fee
    // (platform_fee), a fee_exemption_uses reservation, or existing
    // ledger/audit metadata. Current fee tiers are NEVER used to infer a
    // historical fee. When no trusted source proves the charged fee, no
    // guessed ledger is written; the order is queued for financial review
    // (open fraud flag + audit, recorded once) instead. Balances were
    // already debited by the old flow, so never debit them again here.
    const stamp = nowIso();
    const [feeUse, ledgerRows, auditRows] = await Promise.all([
      this.db.one('SELECT * FROM fee_exemption_uses WHERE order_id=?', order.id),
      this.db.all('SELECT * FROM ledger WHERE order_id=?', order.id),
      this.db.all(`SELECT metadata FROM audit_log WHERE entity='order' AND entity_id=?
        AND action IN ('completed','offer_accepted') ORDER BY created_at DESC`, order.id),
    ]);
    const auditMetas = auditRows.map((r) => { try { return JSON.parse(r.metadata || '{}'); } catch { return {}; } });
    const metaOf = (row) => { try { return JSON.parse(row?.metadata || '{}'); } catch { return {}; } };
    const feeLedger = ledgerRows.find((r) => r.type === 'platform_fee');
    const netLedger = ledgerRows.find((r) => r.type === 'captain_net_fare');
    const exemptionLedger = ledgerRows.find((r) => r.type === 'fee_exemption_applied');
    const finite = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : money(v));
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
      // fee on it (Node parity).
      ?? (order.fee_exempt_applied ? 0 : null)
      ?? auditCharged ?? null;
    if (chargedFee === null) {
      const alreadyQueued = await this.db.one(
        `SELECT id FROM fraud_flags WHERE order_id=?
         AND reason='completed_financials_review_required' AND status='open'`, order.id);
      if (!alreadyQueued) {
        await this.flag(order.captain_id, order.id, 'completed_financials_review_required', 'high');
        await this.audit(actorId, 'order', order.id, 'completed_financials_review_required',
          { reason: 'no_trusted_fee_source', finalFare: order.final_fare });
      }
      return this.getOrder(order.id);
    }
    const feeLedgerId = newId('led'); const netLedgerId = newId('led'); const creditLedgerId = newId('led'); const exemptionLedgerId = newId('led'); const customerFeeLedgerId = newId('led'); const debtLedgerId = newId('led');
    // Backfill only what a trusted source proved; never invent the standard
    // fee from the charged fee (exemptions/discounts make them differ), and
    // never from current tiers.
    const results = await this.db.batch([
      [`UPDATE orders SET platform_fee=COALESCE(platform_fee, ?),
         standard_platform_fee=COALESCE(standard_platform_fee, ?),
         completed_at=COALESCE(completed_at, ?), updated_at=?
         WHERE id=? AND status='completed'`, [chargedFee, standardFee, stamp, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'platform_fee',-platform_fee,?,
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'exemptApplied',fee_exempt_applied,'repaired',json('true'),'feeSource','trusted_stored_record'),?
        FROM orders WHERE id=? AND status='completed'`,
        [feeLedgerId, `order:${order.id}:platform_fee`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_net_fare',final_fare-platform_fee,?,
          json_object('finalFare',final_fare,'chargedFee',platform_fee,'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed'`,
        [netLedgerId, `order:${order.id}:captain_net`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'customer_fee',-COALESCE(customer_fee,0),?,
          json_object('base',customer_fee_base,'freeApplied',customer_fee_free_applied,'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND debt_applied_at IS NOT NULL`,
        [customerFeeLedgerId, `order:${order.id}:customer_fee`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_debt_accrued',-(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),?,
          json_object('captainFee',platform_fee,'customerFee',customer_fee,
            'total',COALESCE(platform_fee,0)+COALESCE(customer_fee,0),'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND debt_applied_at IS NOT NULL`,
        [debtLedgerId, `order:${order.id}:captain_debt`, stamp, order.id]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'coupon_fare_credit_applied',-fare_credit_applied,?,
          json_object('finalFare',final_fare,'platformFunded',json('true'),'captainFareUnchanged',json('true'),'repaired',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND fare_credit_applied>0`,
        [creditLedgerId, `order:${order.id}:fare_credit`, stamp, order.id]],
      // Counter relief backfill from the trusted reservation row only.
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,o.captain_id,o.id,'fee_exemption_applied',u.standard_fee-u.charged_fee,
          'order:' || o.id || ':fee_exemption:' || COALESCE(u.exemption_id, CASE WHEN u.kind='daily_free' THEN 'daily_free' ELSE 'counter' END),
          json_object('exemptionId',u.exemption_id,'source',CASE WHEN u.kind='daily_free' THEN 'daily_free' ELSE u.source END,'kind',u.kind,'standardFee',u.standard_fee,'chargedFee',u.charged_fee,'repaired',json('true')),?
        FROM orders o JOIN fee_exemption_uses u ON u.order_id=o.id
        WHERE o.id=? AND o.status='completed' AND u.charged_fee < u.standard_fee`,
        [exemptionLedgerId, stamp, order.id]],
      [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',?,'completed_financials_repaired',
          json_object('deliveryCodeVerified',json('true'),'standardFee',?,'chargedFee',?,
            'feeSource','trusted_stored_record'),?
        WHERE EXISTS (SELECT 1 FROM ledger WHERE id IN (?,?,?,?,?,?))`,
        [newId('aud'), actorId, order.id, standardFee, chargedFee, stamp, feeLedgerId, netLedgerId, creditLedgerId, exemptionLedgerId, customerFeeLedgerId, debtLedgerId]],
    ]);
    const repaired = changesOf(results[1]) + changesOf(results[2]) + changesOf(results[3]) + changesOf(results[4]) + changesOf(results[5]) + changesOf(results[6]);
    if (repaired > 0) {
      const fresh = await this.getOrder(order.id);
      await this.notify(fresh.captain_id, 'اكتمل الطلب', `صافي أجرتك ${money(fresh.final_fare - fresh.platform_fee)} جنيهًا بعد رسوم المنصة.`, order.id);
      await this.notify(fresh.customer_id, 'اكتمل الطلب', 'تم تأكيد التسليم بالكود واكتمل الطلب.', order.id);
    }
    await this.maybeGrantReferral(order.captain_id);
    return this.getOrder(order.id);
  }
  // Returns { order, alreadyCompleted }: a repeat verify on a completed
  // order — including losing a concurrent-completion race — repairs any
  // missing ledger from trusted stored sources and reports
  // alreadyCompleted, never a second completion/fee/notification set.
  // The endpoint surfaces it as alreadyCompleted/duplicatePrevented
  // (Node parity).
  async completeOrderWithDeliveryCode(order, actorId, deliveryCodeId = null) {
    const fresh = await this.getOrder(order.id);
    if (fresh.status === 'completed') {
      return { order: await this.repairCompletedOrderFinancials(fresh, actorId), alreadyCompleted: true };
    }
    if (fresh.status !== 'delivered') throw httpError(409, 'حدّث الطلب وشوف مرحلته الحالية قبل الإكمال');
    // The standard fee is fixed at offer acceptance (standard_platform_fee
    // snapshot); a later fee-tier change must never reprice an accepted
    // order. Only a legacy order accepted before the snapshot existed has
    // no stored fee; for that transition case alone current tiers are used
    // at completion and the source is recorded in the audit metadata.
    const hasFeeSnapshot = fresh.standard_platform_fee !== null && fresh.standard_platform_fee !== undefined;
    const standardFee = hasFeeSnapshot
      ? money(fresh.standard_platform_fee)
      : feeForFare(fresh.final_fare, await this.feeTiers());
    if (standardFee === null) throw httpError(422, 'شريحة رسوم هذه الأجرة غير مهيأة إداريًا');
    const stamp = nowIso();
    const todayFrom = cairoEarningsPeriods(new Date(stamp)).todayFrom;
    const dailyFreeTotal = captainDailyFreeFeeState(0, this.env.CAPTAIN_DAILY_FREE_FEE_ORDERS).total;
    // DB-04: per-attempt completion token; every dependent statement is
    // gated on it, never on completed_at (same-millisecond verifies).
    const completionToken = newId('completion');
    // Reserve fee relief inside this same D1 batch — never from a
    // pre-batch read. fee_exemption_uses is unique per order; its insert
    // re-checks the counter / grant active window / orders_remaining at
    // batch time, the source debit re-checks them again, and the order
    // claim reads platform_fee from the landed reservation. Two
    // concurrent completions spending the last exempt order therefore
    // land one reservation at fee 0 and one full-fee completion, and a
    // grant expired/revoked before the batch grants no relief at all.
    const codeGate = `(? IS NULL OR EXISTS (SELECT 1 FROM delivery_confirmation_codes
      WHERE id=? AND order_id=o.id AND status='consumed' AND consumed_at=?))`;
    const statements = [];
    if (deliveryCodeId) {
      statements.push([
        `UPDATE delivery_confirmation_codes SET status='consumed', consumed_at=?, updated_at=?
         WHERE id=? AND order_id=? AND status='active' AND attempts<max_attempts AND expires_at>?
           AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='delivered')`,
        [stamp, stamp, deliveryCodeId, fresh.id, stamp, fresh.id],
      ]);
    }
    statements.push(
      // Best relief inside the batch (Node parity): lowest charged fee,
      // non-consumable before consumable on a tie, then earliest expiry.
      // A small percent grant cannot block a full exemption, and a fixed
      // grant covering the fee cannot burn an exempt order for nothing.
      [`INSERT OR IGNORE INTO fee_exemption_uses
          (id,source,exemption_id,order_id,user_id,kind,standard_fee,charged_fee,debited_at,created_at)
        SELECT ?,candidate.source,candidate.exemption_id,candidate.order_id,candidate.user_id,
          candidate.kind,?,candidate.charged_fee,
          CASE WHEN candidate.kind='daily_free' OR (candidate.source='grant' AND candidate.kind<>'orders') THEN ? ELSE NULL END,?
        FROM (
          SELECT 'counter' AS source,NULL AS exemption_id,o.id AS order_id,o.captain_id AS user_id,
            'daily_free' AS kind,0 AS charged_fee,0 AS consumable,NULL AS expires_at,'' AS created_at,0 AS priority
          FROM orders o
          WHERE o.id=? AND o.status='delivered' AND ? > 0
            AND (SELECT COUNT(*) FROM orders prior WHERE prior.captain_id=o.captain_id
              AND prior.status='completed' AND prior.completed_at>=?) < ${dailyFreeTotal}
            AND ${codeGate}
          UNION ALL
          SELECT 'counter',NULL,o.id,o.captain_id,
            'counter',0,1,NULL,'',1
          FROM orders o JOIN users u ON u.id=o.captain_id
          WHERE o.id=? AND o.status='delivered' AND ? > 0 AND u.fee_exempt_orders>0
            AND ${codeGate}
          UNION ALL
          SELECT 'grant',g.id,o.id,o.captain_id,g.kind,
            MIN(?, MAX(0, CASE g.kind
              WHEN 'orders' THEN 0
              WHEN 'time' THEN 0
              WHEN 'percent' THEN ROUND(? * MAX(0, 100 - MIN(100, g.amount)) / 100 * 100) / 100
              WHEN 'fixed' THEN MAX(0, ? - g.amount)
              ELSE ? END)),
            CASE WHEN g.kind='orders' THEN 1 ELSE 0 END,g.expires_at,g.created_at,1
          FROM orders o JOIN fee_exemptions g ON g.user_id=o.captain_id
          WHERE o.id=? AND o.status='delivered' AND ? > 0
            AND g.status='active'
            AND (g.starts_at IS NULL OR g.starts_at<=?)
            AND (g.expires_at IS NULL OR g.expires_at>?)
            AND (g.kind<>'orders' OR g.orders_remaining>0)
            AND ${codeGate}
        ) candidate
        WHERE NOT EXISTS (SELECT 1 FROM fee_exemption_uses WHERE order_id=candidate.order_id)
        ORDER BY candidate.charged_fee ASC,candidate.priority ASC,candidate.consumable ASC,
          candidate.expires_at IS NULL ASC,candidate.expires_at ASC,
          candidate.created_at ASC,candidate.exemption_id ASC
        LIMIT 1`,
        [newId('feeuse'), standardFee, stamp, stamp,
          fresh.id, standardFee, todayFrom, deliveryCodeId, deliveryCodeId, stamp,
          fresh.id, standardFee, deliveryCodeId, deliveryCodeId, stamp,
          standardFee, standardFee, standardFee, standardFee,
          fresh.id, standardFee, stamp, stamp,
          deliveryCodeId, deliveryCodeId, stamp]],
      // Debit the counter only for a landed, not-yet-debited reservation,
      // then mark it debited so a retry can never debit it twice.
      [`UPDATE users SET fee_exempt_orders=fee_exempt_orders-1
        WHERE id=? AND fee_exempt_orders>0
          AND EXISTS (SELECT 1 FROM fee_exemption_uses
            WHERE order_id=? AND source='counter' AND kind='counter' AND debited_at IS NULL)
          AND EXISTS (SELECT 1 FROM orders o WHERE o.id=? AND o.status='delivered'
            AND ${codeGate})`,
        [fresh.captain_id, fresh.id, fresh.id, deliveryCodeId, deliveryCodeId, stamp]],
      [`UPDATE fee_exemption_uses SET debited_at=?
        WHERE order_id=? AND source='counter' AND kind='counter' AND debited_at IS NULL
          AND EXISTS (SELECT 1 FROM orders o WHERE o.id=fee_exemption_uses.order_id
            AND o.status='delivered' AND ${codeGate})`,
        [stamp, fresh.id, deliveryCodeId, deliveryCodeId, stamp]],
      // Debit an orders grant with the full active/window/remaining guard.
      [`UPDATE fee_exemptions SET orders_remaining=orders_remaining-1,
          status=CASE WHEN orders_remaining-1<=0 THEN 'exhausted' ELSE status END, updated_at=?
        WHERE status='active' AND orders_remaining>0
          AND (starts_at IS NULL OR starts_at<=?)
          AND (expires_at IS NULL OR expires_at>?)
          AND EXISTS (SELECT 1 FROM fee_exemption_uses
            WHERE order_id=? AND source='grant' AND kind='orders'
              AND exemption_id=fee_exemptions.id AND debited_at IS NULL)
          AND EXISTS (SELECT 1 FROM orders o WHERE o.id=? AND o.status='delivered'
            AND ${codeGate})`,
        [stamp, stamp, stamp, fresh.id, fresh.id, deliveryCodeId, deliveryCodeId, stamp]],
      [`UPDATE fee_exemption_uses SET debited_at=?
        WHERE order_id=? AND source='grant' AND kind='orders' AND debited_at IS NULL
          AND EXISTS (SELECT 1 FROM orders o WHERE o.id=fee_exemption_uses.order_id
            AND o.status='delivered' AND ${codeGate})`,
        [stamp, fresh.id, deliveryCodeId, deliveryCodeId, stamp]],
    );
    // Customer fee inside the batch (Node parity): base = final fare +
    // actual purchase amount; first 3 completed orders of the customer
    // free, counted at claim time so concurrent completions cannot
    // both spend the last free slot; then 0 / 5 / 2.5% law.
    const feeBaseSql = `(final_fare + CASE WHEN type='purchase'
      THEN COALESCE(actual_purchase_amount, purchase_estimate, 0) ELSE 0 END)`;
    const lawFeeSql = `(CASE WHEN ${feeBaseSql} < ${CUSTOMER_FEE_FREE_UNDER_EGP} THEN 0
      WHEN ${feeBaseSql} <= ${CUSTOMER_FEE_FLAT_UP_TO_EGP} THEN ${CUSTOMER_FEE_FLAT_EGP}
      ELSE ROUND(${feeBaseSql} * ${CUSTOMER_FEE_RATE_ABOVE} * 100) / 100 END)`;
    const freeSql = `((SELECT COUNT(*) FROM orders prior
      WHERE prior.customer_id=orders.customer_id AND prior.status='completed')
      < ${CUSTOMER_FREE_FEE_ORDERS})`;
    const claimIndex = statements.length;
    statements.push([
      `UPDATE orders SET status='completed', completion_token=?, standard_platform_fee=?,
         customer_fee=CASE WHEN ${freeSql} THEN 0 ELSE ${lawFeeSql} END,
         customer_fee_base=${feeBaseSql},
         customer_fee_free_applied=CASE WHEN ${freeSql} THEN 1 ELSE 0 END,
         captain_daily_free_applied=CASE WHEN
           (SELECT COUNT(*) FROM orders prior WHERE prior.captain_id=orders.captain_id
             AND prior.status='completed' AND prior.completed_at>=?) < ${dailyFreeTotal}
           AND NOT EXISTS (SELECT 1 FROM fee_exemption_uses
             WHERE order_id=orders.id AND kind<>'daily_free')
           THEN 1 ELSE 0 END,
         debt_applied_at=?,
         fee_exempt_applied=CASE WHEN EXISTS (SELECT 1 FROM fee_exemption_uses
           WHERE order_id=orders.id
             AND (debited_at IS NOT NULL OR (source='grant' AND kind<>'orders'))
             AND (source='counter' OR kind IN ('orders','time'))) THEN 1 ELSE 0 END,
         platform_fee=COALESCE((SELECT charged_fee FROM fee_exemption_uses
           WHERE order_id=orders.id
             AND (debited_at IS NOT NULL OR (source='grant' AND kind<>'orders'))), ?),
         fare_credit_applied=COALESCE((SELECT MAX(0, MIN(fare_credit_balance, orders.final_fare))
           FROM users WHERE id=orders.customer_id), 0),
         completed_at=?, updated_at=?
       WHERE id=? AND status='delivered'
         AND (? IS NULL OR EXISTS (SELECT 1 FROM delivery_confirmation_codes
           WHERE id=? AND order_id=orders.id AND status='consumed' AND consumed_at=?))`,
      [completionToken, standardFee, todayFrom, stamp, standardFee, stamp, stamp, fresh.id,
        deliveryCodeId, deliveryCodeId, stamp],
    ]);
    const completedByThisBatch = `EXISTS (SELECT 1 FROM orders
      WHERE id=? AND status='completed' AND completion_token=?)`;
    statements.push(
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,o.captain_id,o.id,'fee_exemption_applied',?-o.platform_fee,
          'order:' || o.id || ':fee_exemption:' || COALESCE(u.exemption_id, CASE WHEN u.kind='daily_free' THEN 'daily_free' ELSE 'counter' END),
          json_object('exemptionId',u.exemption_id,'source',CASE WHEN u.kind='daily_free' THEN 'daily_free' ELSE u.source END,'kind',u.kind,'standardFee',?,'chargedFee',o.platform_fee),?
        FROM orders o JOIN fee_exemption_uses u ON u.order_id=o.id
        WHERE o.id=? AND o.status='completed' AND o.completion_token=?
          AND o.platform_fee < ?`,
        [newId('led'), standardFee, standardFee, stamp, fresh.id, completionToken, standardFee]],
      [`UPDATE users SET fare_credit_balance=fare_credit_balance -
          (SELECT fare_credit_applied FROM orders WHERE id=?)
        WHERE id=? AND fare_credit_balance >= (SELECT fare_credit_applied FROM orders WHERE id=?)
          AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed'
            AND completion_token=? AND fare_credit_applied>0)`,
        [fresh.id, fresh.customer_id, fresh.id, fresh.id, completionToken]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'platform_fee',-platform_fee,?,
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'exemptApplied',fee_exempt_applied),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [newId('led'), `order:${fresh.id}:platform_fee`, stamp, fresh.id, completionToken]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_net_fare',final_fare-platform_fee,?,
          json_object('finalFare',final_fare,'chargedFee',platform_fee),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [newId('led'), `order:${fresh.id}:captain_net`, stamp, fresh.id, completionToken]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'customer_fee',-COALESCE(customer_fee,0),?,
          json_object('base',customer_fee_base,'freeApplied',customer_fee_free_applied),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [newId('led'), `order:${fresh.id}:customer_fee`, stamp, fresh.id, completionToken]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,captain_id,id,'captain_debt_accrued',-(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),?,
          json_object('captainFee',platform_fee,'customerFee',customer_fee,
            'total',COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [newId('led'), `order:${fresh.id}:captain_debt`, stamp, fresh.id, completionToken]],
      [`INSERT OR IGNORE INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
        SELECT ?,customer_id,id,'coupon_fare_credit_applied',-fare_credit_applied,?,
          json_object('finalFare',final_fare,'platformFunded',json('true'),'captainFareUnchanged',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=? AND fare_credit_applied>0`,
        [newId('led'), `order:${fresh.id}:fare_credit`, stamp, fresh.id, completionToken]],
    );
    if (deliveryCodeId) {
      statements.push([`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',?,'delivery_code_verified',json_object('attempts',
          (SELECT attempts FROM delivery_confirmation_codes WHERE id=?)),?
        WHERE ${completedByThisBatch}`,
        [newId('aud'), actorId, fresh.id, deliveryCodeId, stamp, fresh.id, completionToken]]);
    }
    const captainNotificationId = newId('ntf');
    const customerNotificationId = newId('ntf');
    const completionDeliveryStatus = this.providers.push.configured
      ? 'pending_provider' : 'skipped_provider_not_configured';
    statements.push(
      [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
        SELECT ?,?,'order',id,'completed',
          json_object('finalFare',final_fare,'standardFee',standard_platform_fee,'standardFeeSource',?,
            'chargedFee',platform_fee,'customerFee',customer_fee,
            'customerFeeBase',customer_fee_base,
            'customerFeeFreeApplied',customer_fee_free_applied,'captainDailyFreeApplied',captain_daily_free_applied,
            'exemptApplied',fee_exempt_applied,'fareCreditApplied',fare_credit_applied,
            'deliveryCodeVerified',json('true')),?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [newId('aud'), actorId,
          hasFeeSnapshot ? 'acceptance_snapshot' : 'legacy_current_tiers_transition',
          stamp, fresh.id, completionToken]],
      [`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
        SELECT ?,captain_id,'اكتمل الطلب',
          'صافي أجرتك ' || printf('%g', final_fare-platform_fee) || ' جنيهًا بعد رسومك.'
          || CASE WHEN captain_daily_free_applied=1 THEN ' الطلب ده من أول 3 طلبات مجانية النهارده من غير رسوم كابتن.' ELSE '' END
          || ' عليك لانجوبيا '
          || printf('%g', MAX(0,
            (SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0) FROM orders
              WHERE captain_id=orders.captain_id AND status='completed' AND debt_applied_at IS NOT NULL)
            - (SELECT COALESCE(SUM(amount),0) FROM ledger
              WHERE user_id=orders.captain_id AND type='captain_debt_settlement')))
          || ' جنيهًا (رسومك ورسوم العميل) تسددها عشان تكمل استلام طلبات.',id,'orders',0,?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [captainNotificationId, stamp, fresh.id, completionToken]],
      [`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
        SELECT ?,customer_id,'اكتمل الطلب',
          CASE WHEN customer_fee_free_applied=1
            THEN 'تم تأكيد التسليم بالكود واكتمل الطلب. الطلب ده من أول 3 طلبات من غير رسوم تطبيق.'
            ELSE 'تم تأكيد التسليم بالكود واكتمل الطلب. رسوم التطبيق '
              || printf('%g', customer_fee) || ' جنيهًا.' END,id,'orders',0,?
        FROM orders WHERE id=? AND status='completed' AND completion_token=?`,
        [customerNotificationId, stamp, fresh.id, completionToken]],
      // Completion is critical: queue the generic device push in the same
      // batch (Node parity), gated on this attempt's completion token.
      ...[captainNotificationId, customerNotificationId].map((notificationId) => [
        `INSERT OR IGNORE INTO notification_deliveries
          (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
         SELECT lower(hex(randomblob(16))),n.id,n.user_id,d.id,'fcm',?,0,?,?
         FROM notifications n
         JOIN push_devices d ON d.user_id=n.user_id AND d.status='active'
         WHERE n.id=? AND EXISTS (SELECT 1 FROM orders
           WHERE id=? AND status='completed' AND completion_token=?)`,
        [completionDeliveryStatus, stamp, stamp, notificationId, fresh.id, completionToken],
      ]),
    );
    // One D1 batch = one transaction: code consumption, completion, balance
    // debits, ledger, audit and notifications land together or not at all.
    // A failed batch leaves the order delivered and the code active for retry.
    const results = await this.db.batch(statements);
    if (!changesOf(results[claimIndex])) {
      const current = await this.getOrder(fresh.id);
      if (current.status === 'completed') {
        return { order: await this.repairCompletedOrderFinancials(current, actorId), alreadyCompleted: true };
      }
      throw httpError(409, 'الكود لم يعد متاحًا');
    }
    await this.syncCaptainDebt(fresh.captain_id);
    await this.maybeGrantReferral(fresh.captain_id);
    await this.recordCaptainRankHistory(fresh.captain_id, fresh.id);
    return { order: await this.getOrder(fresh.id), alreadyCompleted: false };
  }
  // Referral reward, Node parity: once the invited captain is verified
  // and has completed an order, a pending reward row is recorded (unique
  // per invited captain). The pending -> granted transition, both
  // 15-order credits, audit and notifications then land in ONE D1 batch
  // guarded by a per-attempt grant_token. A failed batch leaves the
  // pending row untouched for a safe retry; a concurrent retry loses the
  // transition and credits nothing. The code owner must be an active,
  // verified captain at grant time — suspended, closed, deleted or
  // unverified owners keep the reward pending.
  referralReferrerEligible(referrer) {
    if (!referrer || !hasGrantedRole(referrer, 'captain')) return false;
    if (referrer.verification_status !== 'verified') return false;
    if (referrer.deleted_at || referrer.closed_at) return false;
    if (referrer.status === 'active') return true;
    return referrer.status === 'suspended' && referrer.ban_until
      && Date.parse(referrer.ban_until) <= Date.now();
  }
  // Account-link risk signals (Node parity): only strong identity links
  // count — same normalized phone/email variant, same verification
  // reference, same national-id/driving-license file, referrer personally
  // the customer on a completed order, or a burst of referred accounts.
  // Shared IP/network/device is NEVER a signal and no raw shared value is
  // stored, only its SHA-256. A signal holds the reward for human review;
  // it never bans anyone by itself.
  async referralRiskSignals(referrer, captain) {
    const signals = [];
    const add = async (type, value, severity, details = {}) => {
      if (value) signals.push({ type, hash: await sha256Hex(`${type}:${value}`), severity, details });
    };
    const referrerPhone = normalizeAccountPhone(referrer.phone);
    const captainPhone = normalizeAccountPhone(captain.phone);
    if (referrerPhone && referrerPhone === captainPhone) {
      await add('shared_normalized_phone', captainPhone, 'high');
    }
    const referrerEmail = normalizedEmailVariant(referrer.email);
    const captainEmail = normalizedEmailVariant(captain.email);
    if (referrerEmail && referrerEmail === captainEmail) {
      await add('shared_email_variant', captainEmail, 'high');
    }
    const cleanRef = (v) => String(v || '').trim().toLowerCase().replace(/[\s-]/g, '');
    const referrerRef = cleanRef(referrer.verification_document_reference);
    const captainRef = cleanRef(captain.verification_document_reference);
    if (referrerRef.length >= 4 && referrerRef === captainRef) {
      await add('shared_verification_reference', captainRef, 'high');
    }
    for (const doc of await this.db.all(`SELECT d1.document_type, d1.sha256 FROM captain_documents d1
        JOIN captain_documents d2 ON d2.captain_id=? AND d2.document_type=d1.document_type
          AND d2.sha256=d1.sha256 AND d2.status NOT IN ('superseded','expired')
        WHERE d1.captain_id=? AND d1.status NOT IN ('superseded','expired')
          AND d1.document_type IN ('national_id','national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license')`,
      referrer.id, captain.id)) {
      await add('shared_identity_document', `${doc.document_type}:${doc.sha256}`, 'high',
        { documentType: doc.document_type });
    }
    const direct = await this.db.one(`SELECT COUNT(*) c FROM orders
      WHERE captain_id=? AND customer_id=? AND status='completed'`, captain.id, referrer.id);
    if (direct.c > 0) {
      await add('referrer_was_customer', `${referrer.id}:${captain.id}`, 'medium',
        { completedOrders: direct.c });
    }
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const burst = await this.db.one(`SELECT COUNT(*) c FROM users
      WHERE referred_by=? AND created_at>=?`, referrer.id, since);
    if (burst.c >= 5) {
      await add('referral_burst_24h', referrer.id, 'medium', { referredAccounts24h: burst.c });
    }
    return signals;
  }
  async holdReferralForRiskReview(reward, referrer, captain, stamp) {
    if (reward.risk_review_status === 'approved') return false;
    if (reward.risk_review_status === 'rejected') return true;
    const signals = await this.referralRiskSignals(referrer, captain);
    const statements = signals.map((signal) => [
      `INSERT OR IGNORE INTO account_risk_signals
        (id,user_id,related_user_id,signal_type,signal_hash,severity,status,details,created_at)
        VALUES(?,?,?,?,?,?,'open',?,?)`,
      [newId('risk'), captain.id, referrer.id, signal.type, signal.hash,
        signal.severity, JSON.stringify(signal.details), stamp],
    ]);
    if (statements.length) await this.db.batch(statements);
    const open = await this.db.all(`SELECT signal_type FROM account_risk_signals
      WHERE user_id=? AND related_user_id=? AND status='open' ORDER BY signal_type`,
      captain.id, referrer.id);
    if (!open.length) {
      if (reward.risk_review_status === 'pending_review') {
        await this.db.run(`UPDATE referral_rewards SET risk_review_status='clear',
          risk_reasons=NULL, updated_at=? WHERE id=? AND status='pending'`, stamp, reward.id);
      }
      return false;
    }
    const reasons = [...new Set(open.map((row) => row.signal_type))];
    const wasPending = reward.risk_review_status === 'pending_review';
    await this.db.run(`UPDATE referral_rewards SET risk_review_status='pending_review',
        risk_reasons=?, updated_at=? WHERE id=? AND status='pending'`,
      JSON.stringify(reasons), stamp, reward.id);
    if (!wasPending) {
      await this.audit(captain.id, 'referral', reward.id, 'risk_review_required',
        { referrerId: referrer.id, reasons });
      await alertOperationalFailure(this.env, { entity: 'referral_reward',
        entityId: reward.id, action: 'risk_review_alert', code: 'referral_risk_review',
        dedupeMs: 24 * 60 * 60 * 1000,
        body: 'في مكافأة دعوة كابتن محتاجة مراجعة بشرية قبل الصرف. افتح إدارة الدعوات في لوحة الإدارة.' });
    }
    return true;
  }
  async maybeGrantReferral(captainId) {
    const captain = await this.db.one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || !captain.referred_by || captain.referred_by === captain.id) return false;
    if (captain.verification_status !== 'verified') return false;
    const completed = await this.db.one(
      "SELECT COUNT(*) c FROM orders WHERE captain_id=? AND status='completed'", captainId,
    );
    if (completed.c < 1) return false;
    const referrer = await this.db.one('SELECT * FROM users WHERE id=?', captain.referred_by);
    if (!referrer || !hasGrantedRole(referrer, 'captain')) return false;
    const stamp = nowIso();
    await this.db.run(
      `INSERT OR IGNORE INTO referral_rewards
        (id,referrer_id,referred_id,exempt_orders,status,created_at,updated_at)
       VALUES(?,?,?,?, 'pending', ?, ?)`,
      newId('ref'), referrer.id, captain.id, REFERRAL_EXEMPT_ORDERS, stamp, stamp,
    );
    const reward = await this.db.one('SELECT * FROM referral_rewards WHERE referred_id=?', captainId);
    if (!reward || reward.status !== 'pending' || reward.referrer_id !== referrer.id) return false;
    if (await this.holdReferralForRiskReview(reward, referrer, captain, stamp)) return false;
    if (!this.referralReferrerEligible(referrer)) return false;
    const grantToken = newId('refgrant');
    const ownerCaptainSql = CAPTAIN_ACCOUNT_SQL.replace(/\brole\b/g, 'owner.role')
      .replace(/\bmulti_role_enabled\b/g, 'owner.multi_role_enabled')
      .replace(/\bgranted_roles\b/g, 'owner.granted_roles')
      .replace(/\bgranted_role_expiries\b/g, 'owner.granted_role_expiries');
    const guard = {
      sql: 'EXISTS (SELECT 1 FROM referral_rewards WHERE id=? AND status=\'granted\' AND grant_token=?)',
      params: [reward.id, grantToken],
    };
    const statements = [
      [`UPDATE referral_rewards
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
              AND ${ownerCaptainSql})`,
        [stamp, grantToken, stamp, reward.id, stamp]],
      [`UPDATE users SET fee_exempt_orders=fee_exempt_orders+?
        WHERE id IN (?,?) AND ${guard.sql}`,
        [REFERRAL_EXEMPT_ORDERS, referrer.id, captain.id, ...guard.params]],
      this.auditStatement(captain.id, 'referral', captain.id, 'reward_granted',
        { referrerId: referrer.id, exemptOrders: REFERRAL_EXEMPT_ORDERS, rewardId: reward.id }, guard),
      ...(await this.notifyStatements(referrer.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.', null, guard)),
      ...(await this.notifyStatements(captain.id, 'مكافأة دعوة كابتن', 'حصلت على إعفاء رسوم 15 طلبًا.', null, guard)),
    ];
    const results = await this.db.batch(statements);
    if (!changesOf(results[0])) return false;
    if (changesOf(results[1]) !== 2) throw httpError(409, 'تعذر منح مكافأة الدعوة الآن');
    return true;
  }
  // Expired temporary role grants are pruned on first authenticated use
  // (Node parity): granted_roles/active_role fall back and every device
  // session in an expired role is demoted in place, never signed out.
  // A temporary ban must actually end (P0 A3): banning deletes every
  // session, so reactivation cannot live only in authenticate/refresh —
  // those need a live session that no longer exists, and the ban became a
  // permanent lockout until an admin intervened. Every entry path (login,
  // Google, authenticate, refresh) calls this before its status check.
  // Closed/deleted accounts are never resurrected, and the guarded UPDATE
  // loses safely to a concurrent close/ban.
  async reactivateIfBanExpired(account) {
    if (!account || account.status !== 'suspended' || !account.ban_until
      || account.closed_at || account.deleted_at) return account;
    const banUntilMs = Date.parse(account.ban_until);
    if (!Number.isFinite(banUntilMs)) {
      // A corrupt ban_until proves nothing about expiry: never reactivate
      // on NaN (NaN > now is false, which used to lift the ban). Keep the
      // account suspended and audit once for an admin to repair.
      if (!await this.db.one("SELECT 1 x FROM audit_log WHERE entity='user' AND entity_id=? AND action='ban_until_corrupt' LIMIT 1", account.id)) {
        await this.audit(account.id, 'user', account.id, 'ban_until_corrupt', {});
      }
      return account;
    }
    if (banUntilMs > Date.now()) return account;
    const changed = await this.db.run(
      "UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL WHERE id=? AND status='suspended' AND ban_until=? AND closed_at IS NULL AND deleted_at IS NULL",
      account.id, account.ban_until,
    );
    if (changesOf(changed)) {
      account.status = 'active'; account.ban_until = null; account.ban_reason = null;
      await this.audit(account.id, 'user', account.id, 'ban_expired_reactivated', {});
    }
    return account;
  }
  async pruneExpiredRoleGrants(account) {
    if (!account) return account;
    const expired = expiredGrantedRoles(account);
    if (!expired.length) return account;
    const remaining = grantedRoles(account);
    const fallback = remaining.includes(account.active_role) ? account.active_role : baseRole(account);
    const expiries = activeRoleGrantExpiries(account, remaining);
    await this.db.batch([
      ['UPDATE users SET granted_roles=?, granted_role_expiries=?, active_role=?, multi_role_enabled=? WHERE id=?',
        [remaining.length ? JSON.stringify(remaining) : null,
         Object.keys(expiries).length ? JSON.stringify(expiries) : null,
         fallback, remaining.length ? 1 : 0, account.id]],
      [`UPDATE sessions SET active_role=? WHERE user_id=? AND active_role IN (${expired.map(() => '?').join(',')})`,
        [fallback, account.id, ...expired]],
      ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), account.id, 'user', account.id, 'role_grant_expired',
         JSON.stringify(sanitizeMetadata({ roles: expired, fallbackRole: fallback })), nowIso()]],
    ]);
    return this.db.one('SELECT * FROM users WHERE id=?', account.id);
  }
  async authenticate() {
    const token = sessionToken(this.request);
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const row = await this.db.one(
      `SELECT u.*, s.active_role AS session_active_role, s.created_at AS session_created_at,
              s.expires_at AS session_expires_at, s.last_seen_at AS session_last_seen_at, s.revoked_at AS session_revoked_at,
              s.session_id AS session_stable_id
       FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`, tokenHash,
    );
    if (!row || row.session_revoked_at) return null;
    const now = Date.now();
    const absoluteExpiry = Date.parse(row.session_created_at) + SESSION_ABSOLUTE_MS;
    if (absoluteExpiry <= now) { await this.db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash); return null; }
    // Access expiry + 30-day idle enforced (Node parity): the client then
    // silently rotates via refresh cookie/Keystore; the row survives access
    // expiry so refresh can rotate, and refresh enforces idle + absolute.
    const accessExpiry = Date.parse(row.session_expires_at || row.session_last_seen_at || row.session_created_at);
    if (!(accessExpiry > now)) return null;
    // Legacy long access expiry clamps to the short window on first use.
    if (accessExpiry > now + ACCESS_TOKEN_MS) {
      await this.db.run('UPDATE sessions SET expires_at=? WHERE token_hash=?',
        new Date(Math.min(now + ACCESS_TOKEN_MS, absoluteExpiry)).toISOString(), tokenHash);
    }
    if (now - Date.parse(row.session_last_seen_at || row.session_created_at) > SESSION_IDLE_MS) return null;
    await this.reactivateIfBanExpired(row);
    if (row.status !== 'active' || row.deleted_at || row.closed_at) {
      await this.db.run('DELETE FROM sessions WHERE token_hash=?', tokenHash);
      return null;
    }
    if (!row.session_last_seen_at || now - Date.parse(row.session_last_seen_at) > 60 * 60 * 1000) {
      // Idle clock only; access expiry never slides (Node parity).
      await this.db.run('UPDATE sessions SET last_seen_at=? WHERE token_hash=?', nowIso(), tokenHash);
    }
    const { session_active_role, session_created_at, session_expires_at, session_last_seen_at, session_revoked_at, session_stable_id, ...rawAccount } = row;
    const account = await this.pruneExpiredRoleGrants(rawAccount);
    this.user = withEffectiveRole(account, session_active_role);
    this.user.sessionId = session_stable_id || tokenHash.slice(0, 16);
    this.user.sessionCreatedAt = session_created_at;
    return this.user;
  }
  async sendAuth(rawUser, status) {
    const user = withEffectiveRole(await this.pruneExpiredRoleGrants(rawUser));
    const issued = await this.issueSession(user);
    const [publicUser, points] = await Promise.all([
      this.publicUser(user),
      user.role === 'captain' ? this.pointState(user.id) : null,
    ]);
    return json(this.request, status, authPayload(this.request, publicUser, issued.token, issued.refreshToken, points),
      { 'Set-Cookie': [sessionCookie(this.request, issued.token), refreshCookie(this.request, issued.refreshToken)] });
  }
}

export async function handleRequest(request, env = {}) {
  const suppliedRequestId = request.headers.get('X-Request-Id') || '';
  requestEnvs.set(request, env);
  requestIds.set(request, /^[A-Za-z0-9._-]{8,80}$/.test(suppliedRequestId)
    ? suppliedRequestId : crypto.randomUUID());
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    const origin = request.headers.get('Origin');
    if (origin && !allowedCorsOrigin(origin, env)) {
      return json(request, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' }, {}, env);
    }
    if (!validatePreflight(request.headers.get('Access-Control-Request-Method'),
      request.headers.get('Access-Control-Request-Headers'))) {
      return json(request, 403, { error: 'طلب غير مسموح', code: 'preflight_not_allowed' }, {}, env);
    }
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (!mutationOriginAllowed(method, pathname, request.headers.get('Origin'), env)) {
    return json(request, 403, { error: 'مصدر الطلب غير مسموح', code: 'origin_not_allowed' }, {}, env);
  }
  if (!pathname.startsWith('/api/')) {
    return json(request, 404, { error: 'المسار غير موجود' });
  }

  const ctx = new ApiContext(request, env);
  if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/version' || pathname === '/api/readiness')) {
    // C-11: unauthenticated and polled; cap it. Fail open only when the
    // counter store itself is unavailable (readiness then reports the
    // degradation instead of masking it behind a limiter error).
    try { await rateLimit(ctx, request, 'public-health'); }
    catch (error) { if (error.code === 'rate_limited') throw error; }
    const started = Date.now();
    let database = 'ok'; let schema = 'ok';
    try { await ctx.db.one('SELECT 1 AS ok'); } catch { database = 'error'; }
    if (pathname === '/api/readiness' && database === 'ok') {
      // 15s cache per D1 binding: readiness is unauthenticated and must not
      // be a query-amplification lever, but a fixed schema is re-proven
      // within seconds, never masked indefinitely.
      const cached = readinessCache.get(env.DB);
      if (cached && Date.now() - cached.at < 15000) schema = cached.schema;
      else {
        try {
          const { tableColumns, indexRows, uniqueRows } =
            schemaRowsFromMaster(await ctx.db.all(SCHEMA_MASTER_SQL));
          schema = readinessSchemaOk(tableColumns, indexRows, uniqueRows) ? 'ok' : 'missing';
        } catch { schema = 'error'; }
        // Cache only a proven-ok schema: a missing one must be re-proven
        // immediately after runtime ensure heals it, never masked by cache.
        if (schema === 'ok' && env.DB && (typeof env.DB === 'object' || typeof env.DB === 'function')) {
          readinessCache.set(env.DB, { at: Date.now(), schema });
        }
      }
    }
    // A missing delivery-code secret makes completion impossible in
    // production: not ready, however healthy the schema looks (DB-05).
    const ready = database === 'ok' && schema === 'ok'
      && (pathname !== '/api/readiness' || ctx.deliveryCodeConfigured());
    // C-11: public health/readiness is minimal (no schema, environment,
    // build, latency or provider configuration to reconnoitre); the
    // detailed view stays available to signed-in admin/developer staff.
    let staffDetail = false;
    if (request.headers.get('authorization') || request.headers.get('cookie')) {
      try {
        const viewer = await ctx.authenticate();
        staffDetail = Boolean(viewer) && (['admin', 'developer'].includes(viewer.role)
          || await ctx.hasCap('settings.view', viewer));
      } catch { staffDetail = false; }
    }
    return json(request, ready ? 200 : 503, {
      ok: ready, status: ready ? 'ok' : 'degraded',
      app: 'انجوبيا', version: env.APP_VERSION || APP_VERSION,
      database, time: nowIso(), requestId: requestIds.get(request),
      ...(staffDetail ? {
        build: env.BUILD_SHA || env.GIT_SHA || null,
        environment: env.ENVIRONMENT || 'production',
        databaseLatencyMs: Date.now() - started, timezone: 'Africa/Cairo',
        ...(pathname === '/api/readiness'
          ? { schema, deliveryCodeConfigured: ctx.deliveryCodeConfigured() } : {}),
      } : {}),
    }, {}, env);
  }
  await ensureSeedData(ctx.db, ctx.env);
  const rawBody = ['POST', 'PUT', 'PATCH'].includes(method) ? await readRawBody(request, bodyLimitForPath(pathname)) : '';
  let body = parseJsonBody(rawBody);
  await ctx.authenticate();
  const user = ctx.user;
  await ctx.requireLegalConsent(method, pathname);
  if (method === 'GET' && pathname === '/api/config') {
    await rateLimit(ctx, request, 'public-config', user?.id || '');
    // C-11: public config carries only what the client renders (fares,
    // fees, versions, legal). Provider topology/configuration and build
    // identity are staff-only detail, not public reconnaissance.
    const staffDetail = Boolean(user) && (['admin', 'developer'].includes(user.role)
      || await ctx.hasCap('settings.view'));
    const tiers = await ctx.feeTiers();
    return json(request, 200, {
      appName: 'انجوبيا', version: env.APP_VERSION || APP_VERSION, androidApp: androidAppConfig(env), clientUpdate: clientUpdateConfig(env),
      minCaptainFare: MIN_CAPTAIN_FARE,
      freeNegotiationsPerDay: FREE_NEGOTIATIONS_PER_DAY,
      extraNegotiationPrice: EXTRA_NEGOTIATION_PRICE,
      feeTiers: tiers,
      googleSignInConfigured: true, legalDocuments: LEGAL_DOCUMENTS, complaintSlaHours: COMPLAINT_SLA_HOURS, captainDocumentUploadsEnabled: ctx.captainDocumentUploadsEnabled(),
      trust: { newUserCompletedOrders: TRUST_NEW_COMPLETED, newCompletedOrders: TRUST_NEW_COMPLETED, rankingMinCompletedOrders: RANKING_MIN_COMPLETED, limitedPurchaseEgp: TRUST_LIMITED_PURCHASE_EGP, purchasedPointsExcluded: true, explanation: 'الثقة من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط؛ شراء نقاط التفاوض لا يرفعها.' }, activityRank: { levels: ACTIVITY_RANK_LEVELS, retained: true, purchasable: false, affectsFare: false, affectsFees: false, affectsPriority: false, affectsTrust: false, explanation: 'مستوى نشاط مستقل من طلبات حقيقية مكتملة، لا يُشترى ولا يؤثر في الأجرة أو الرسوم أو الأولوية أو الثقة.' },
      ...(staffDetail ? {
        build: env.BUILD_SHA || env.GIT_SHA || null,
        feeAbove200Configured: tiers.some((t) => t.minFare > 200 || t.maxFare === null || t.maxFare > 200),
        mapsProvider: env.GOOGLE_MAPS_API_KEY ? 'google-configured' : 'openstreetmap-manual-fallback',
        paymentProviderConfigured: ctx.providers.payment.configured,
        phoneVerificationConfigured: ctx.providers.phoneVerification.configured,
        pushConfigured: ctx.providers.push.configured,
        providers: ctx.providers,
        deliveryCodeConfigured: ctx.deliveryCodeConfigured(),
      } : {}),
    });
  }


  const paymentWebhook = pathname.match(/^\/api\/webhooks\/payment\/([a-z0-9_-]+)$/i);
  if (method === 'POST' && paymentWebhook) {
    const provider = paymentWebhook[1].toLowerCase();
    // C-18: forged signatures charge the separate webhook-invalid bucket
    // (peeked before verification, charged only on failure), so they
    // cannot exhaust the legitimate provider quota; verified events
    // charge the webhook bucket below.
    await rateLimit(ctx, request, 'webhook-invalid', provider, { peek: true });
    const status = ctx.providers.payment;
    if (!status.configured || status.provider !== provider) {
      await rateLimit(ctx, request, 'webhook-invalid', provider);
      const error = httpError(503, 'بوابة الدفع غير مفعلة'); error.code = 'provider_not_configured'; throw error;
    }
    if (!await verifyHmacWebhook({ rawBody,
      signature: request.headers.get('x-ingobia-signature') || request.headers.get('x-payment-signature'),
      timestamp: request.headers.get('x-ingobia-timestamp') || request.headers.get('x-payment-timestamp'),
      secret: env.PAYMENT_WEBHOOK_SECRET })) {
      await rateLimit(ctx, request, 'webhook-invalid', provider);
      const error = httpError(401, 'توقيع إشعار الدفع غير صحيح'); error.code = 'invalid_webhook_signature'; throw error;
    }
    await rateLimit(ctx, request, 'webhook', provider);
    const event = normalizePaymentWebhookEvent(body);
    if (!event.eventId || !event.status) throw httpError(422, 'حدث دفع غير مكتمل');
    const payloadHash = await sha256Hex(rawBody);
    const claimToken = newId('claim');
    const claimExpiresAt = new Date(Date.now() + 120 * 1000).toISOString();
    const purchase = event.purchaseId ? await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', event.purchaseId)
      : event.providerCheckoutId ? await ctx.db.one('SELECT * FROM point_purchases WHERE provider=? AND provider_checkout_id=?', provider, event.providerCheckoutId) : null;
    // Claim before processing, with an expiry: if this Worker dies after
    // recording the event but before finishing it, the provider retry
    // reclaims the received/processing row once the claim expires (legacy
    // received rows have no claim and reclaim immediately) instead of
    // being answered "duplicate" for work that never completed. An active
    // claim answers 409 so the provider retries later. Processing itself
    // stays idempotent (conditional purchase claim/transition), so a
    // reclaim after a partial failure cannot double-credit.
    let eventRowId = null;
    let reclaimed = false;
    for (let attempt = 0; attempt < 2 && !eventRowId; attempt += 1) {
      const existingEvent = await ctx.db.one(
        'SELECT * FROM provider_events WHERE provider=? AND event_id=?', provider, event.eventId);
      if (existingEvent && existingEvent.payload_hash !== payloadHash) {
        // Same event id, different signed payload: never a duplicate.
        await ctx.flag(purchase?.captain_id || null, null,
          'Payment webhook event id reused with different payload', 'high');
        await ctx.audit(null, 'provider_event', existingEvent.id, 'payment_webhook_payload_conflict',
          { provider, eventId: event.eventId, purchaseId: existingEvent.entity_id || purchase?.id || null });
        throw httpError(409, 'معرف حدث الدفع مستخدم لمحتوى مختلف', 'provider_event_payload_conflict');
      }
      if (existingEvent && !['received', 'processing'].includes(existingEvent.status)) {
        return json(request, 200, { ok: true, duplicate: true, status: existingEvent.status });
      }
      await ctx.assertIncidentOpen('money');
      if (existingEvent) {
        const claimed = await ctx.db.run(`UPDATE provider_events
          SET status='processing', claim_token=?, claim_expires_at=?,
            attempts=attempts+1, last_error=NULL, processed_at=NULL,
            entity_id=COALESCE(entity_id, ?)
          WHERE id=? AND payload_hash=? AND status IN ('received','processing')
            AND (claim_expires_at IS NULL OR claim_expires_at<=?)`,
          claimToken, claimExpiresAt, purchase?.id || null,
          existingEvent.id, payloadHash, nowIso());
        if (!changesOf(claimed)) {
          throw httpError(409, 'حدث الدفع قيد المعالجة، أعد المحاولة', 'provider_event_in_progress');
        }
        eventRowId = existingEvent.id;
        reclaimed = true;
        break;
      }
      const candidateId = newId('evt');
      try {
        await ctx.db.run(`INSERT INTO provider_events
          (id,provider,event_id,event_type,entity_type,entity_id,payload_hash,status,
           claim_token,claim_expires_at,attempts,received_at)
          VALUES(?,?,?,?, 'point_purchase', ?, ?, 'processing', ?, ?, 1, ?)`,
          candidateId, provider, event.eventId, event.type, purchase?.id || null,
          payloadHash, claimToken, claimExpiresAt, nowIso());
        eventRowId = candidateId;
      } catch (error) {
        // Lost an insert race: loop once to classify the winner's row
        // (duplicate / payload conflict / reclaim / in-progress).
        if (attempt === 1) throw error;
      }
    }
    let outcome = 'ignored';
    try {
      if (purchase) {
        await ctx.expirePointPurchases(purchase.id);
        const current = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchase.id);
        const checkoutMatches = Boolean(current.provider_checkout_id && event.providerCheckoutId
          && current.provider === provider && current.provider_checkout_id === event.providerCheckoutId);
        const amountMatches = event.amount !== null && Math.abs(event.amount - current.amount) < 0.005;
        const currencyMatches = event.currency === (current.currency || 'EGP');
        if (!checkoutMatches || !amountMatches || !currencyMatches) {
          outcome = 'rejected_mismatch';
          await ctx.flag(current.captain_id, null, 'Payment webhook checkout/amount/currency mismatch', 'high');
        } else if (event.status === 'confirmed') {
          try {
            outcome = (current.status === 'disputed' && current.confirmed_at
              ? (await ctx.transitionPointPurchase(current, null, 'resolve', { reason: 'provider_confirmed', method: 'provider_webhook' })).changed
              : await ctx.confirmPointPurchase(current, null, 'provider_webhook', event.providerCheckoutId)) ? 'processed' : 'ignored';
          } catch (error) {
            if (error.code !== 'account_not_active') throw error;
            outcome = 'ignored_account_not_active';
          }
        } else if (['rejected', 'failed', 'expired', 'disputed', 'refunded'].includes(event.status)) {
          const action = { rejected: 'reject', failed: 'fail', expired: 'expire', disputed: 'dispute', refunded: 'refund' }[event.status];
          const transition = await ctx.transitionPointPurchase(current, null, action, {
            reason: `provider_${event.status}`, method: 'provider_webhook',
          });
          outcome = transition.changed ? 'processed' : 'ignored';
        } else if (event.status === 'pending' && current.status === 'pending') {
          await ctx.db.run("UPDATE point_purchases SET provider_status='pending_provider', updated_at=? WHERE id=? AND status='pending'", nowIso(), current.id);
          outcome = 'processed';
        }
      }
      await ctx.db.run(`UPDATE provider_events
        SET status=?, processed_at=?, claim_token=NULL, claim_expires_at=NULL, last_error=NULL
        WHERE id=? AND claim_token=?`, outcome, nowIso(), eventRowId, claimToken);
      await ctx.audit(null, 'provider_event', eventRowId, `payment_webhook_${outcome}`,
        { provider, eventId: event.eventId, purchaseId: purchase?.id || null, status: event.status, reclaimed });
    } catch (error) {
      // Release the claim so the provider retry reclaims immediately; a
      // hard crash without this catch is covered by claim expiry. The
      // conditional update cannot reopen an event another claim finished.
      try {
        await ctx.db.run(`UPDATE provider_events
          SET status='received', claim_token=NULL, claim_expires_at=NULL, last_error=?
          WHERE id=? AND claim_token=? AND status='processing'`,
          String(error?.code || 'processing_failed').slice(0, 120), eventRowId, claimToken);
      } catch { /* claim expiry still allows reclaim */ }
      throw error;
    }
    return json(request, 200, { ok: true, duplicate: false, status: outcome, purchaseId: purchase?.id || null, reclaimed });

  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    await rateLimit(ctx, request, 'register');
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
    const gender = ctx.validGender(body.gender);
    if (!gender) throw httpError(422, 'اختر النوع لإتمام التسجيل');
    // Per-number limit on the normalized phone (Node parity): rotating
    // IPs cannot keep probing/re-registering one number; generic 429.
    await rateLimit(ctx, request, 'register-phone',
      `phone:${(await sha256Hex(phone)).slice(0, 32)}`);
    // C-20 (Node parity): deleted-under-suspension identity restriction.
    await ctx.assertIdentityNotRestricted('phone', phone);
    if (email) await ctx.assertIdentityNotRestricted('email', normalizedEmailVariant(email));
    const phoneVariants = accountPhoneVariants(phone);
    if (await ctx.db.one(
      `SELECT id FROM users WHERE phone IN (${phoneVariants.map(() => '?').join(',')})
        OR (? IS NOT NULL AND email=?)`, ...phoneVariants, email, email)) {
      throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
    }
    let referredBy = null;
    if (role === 'captain' && body.referralCode) {
      const referrer = await ctx.db.one(
        'SELECT * FROM users WHERE referral_code=?',
        (boundedTextInput(body.referralCode, 32) || '').toUpperCase(),
      );
      if (!referrer || !hasGrantedRole(referrer, 'captain')) throw httpError(422, 'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل', 'google_referral_invalid');
      referredBy = referrer.id;
    }
    const vehicleType = ctx.parseCaptainVehicleInput(body.vehicleType);
    const userId = newId('usr');
    const passwordHash = await hashPassword(body.password);
    // C-08 (Node parity): uniqueness inside the INSERT over every legacy
    // phone spelling + email; dependent rows are guarded on the user
    // having landed, so a lost race is a clean 409, never a UNIQUE 500
    // or orphan consent/audit/wallet rows.
    const landed = { sql: 'EXISTS (SELECT 1 FROM users WHERE id=?)', params: [userId] };
    const statements = [[
      `INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,
        vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE phone IN (${phoneVariants.map(() => '?').join(',')})
         OR (? IS NOT NULL AND email=?))`,
      [userId, role, name, phone, email, passwordHash, 'active',
        role === 'captain' ? 'pending' : 'not_required', vehicleType,
        vehiclePlateInput(body), gender, await uniqueReferralCode(ctx.db), referredBy, nowIso(),
        ...phoneVariants, email, email],
    ]];
    if (role === 'captain') statements.push([
      'INSERT INTO point_wallets SELECT ?,0 WHERE EXISTS (SELECT 1 FROM users WHERE id=?)',
      [userId, userId]]);
    // Chaos parity with Node's single transaction: consent + audit ride in
    // the same batch, so a database failure mid-register leaves no
    // half-written account without its consent/audit rows.
    for (const doc of role === 'captain' ? ['privacy', 'captainGuide'] : ['privacy', 'customerTerms']) {
      statements.push([`INSERT OR IGNORE INTO consent_records SELECT ?,?,?,?,?,?
        WHERE EXISTS (SELECT 1 FROM users WHERE id=?)`,
        [newId('con'), userId, doc, LEGAL_DOCUMENTS[doc].version, 'register', nowIso(), userId]]);
    }
    statements.push(ctx.auditStatement(userId, 'user', userId, 'registered',
      { role, referredBy, legalVersions: LEGAL_DOCUMENTS }, landed));
    let registerResults;
    try {
      registerResults = await ctx.db.batch(statements);
    } catch (error) {
      if (String(error.message || error).toLowerCase().includes('unique')) {
        throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
      }
      throw error;
    }
    if (!changesOf(registerResults[0])) throw httpError(409, 'رقم الهاتف أو البريد مسجل بالفعل');
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    await rateLimit(ctx, request, 'login');
    const identifier = latinDigits(body.identifier || body.phone || body.email || '').trim();
    await rateLimit(ctx, request, 'login-identity', (await sha256Hex(normalizeLoginIdentity(identifier))).slice(0, 24));
    const loginVariants = accountPhoneVariants(identifier);
    const found = loginVariants.length
      ? await ctx.db.one(
          `SELECT * FROM users WHERE phone IN (${loginVariants.map(() => '?').join(',')}) OR email=?`,
          ...loginVariants, identifier.toLowerCase())
      : await ctx.db.one('SELECT * FROM users WHERE email=?', identifier.toLowerCase());
    if (!found || !(await verifyPassword(body.password || '', found.password_hash))) {
      if (found) await ctx.audit(found.id, 'user', found.id, 'login_failed', { method: 'password' });
      throw httpError(401, 'بيانات الدخول غير صحيحة');
    }
    await ctx.reactivateIfBanExpired(found);
    if (found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'account_suspended');
    await ctx.audit(found.id, 'user', found.id, 'login_success', { method: 'password' });
    return ctx.sendAuth(found, 200);
  }
  if (method === 'POST' && pathname === '/api/auth/google') {
    await rateLimit(ctx, request, 'google');
    const identity = await verifyFirebaseGoogleIdToken(body.idToken, {
      projectId: env.FIREBASE_PROJECT_ID || 'captain-ingobia',
      jwks: env.FIREBASE_JWKS || null,
      fetchImpl: env.FIREBASE_JWKS_FETCH || undefined,
    });
    // Identity row only: the account itself is re-read in full below so
    // granted_role_expiries (and every other column) reaches
    // pruneExpiredRoleGrants in sendAuth. A partial JOIN projection here
    // once hid expired temporary roles from the first auth response.
    const linked = await ctx.db.one(
      'SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject,
    );
    if (user) {
      if (linked && linked.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
      if (user.email && user.email.toLowerCase() !== identity.email) {
        throw httpError(409, 'بريد Google مختلف عن بريد حسابك الحالي', 'google_email_mismatch');
      }
      if (!linked && !user.email
        && await ctx.db.one('SELECT id FROM users WHERE email=? AND id<>?', identity.email, user.id)) {
        // Never silently merge into, or steal the email of, the other
        // account just because this signed-in account has no email yet.
        throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
      }
      if (!linked) {
        // C-08 (Node parity): linking a new login identity is step-up
        // sensitive; the Google token counts only with a recent auth_time.
        await ctx.assertIdentityNotRestricted('google', identity.subject);
        await ctx.assertIdentityNotRestricted('email', normalizedEmailVariant(identity.email));
        const googleAgeMs = Number.isFinite(identity.authTime)
          ? Date.now() - identity.authTime * 1000 : Infinity;
        if (!(googleAgeMs >= 0 && googleAgeMs <= STEP_UP_MAX_AGE_MS)) {
          await ctx.requireStepUp({ password: body.password });
        }
      }
      const statements = [];
      if (!linked) statements.push([
        'INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
        ['google', identity.subject, user.id, identity.email, nowIso(), nowIso()],
      ]);
      if (!user.email) statements.push(['UPDATE users SET email=? WHERE id=?', [identity.email, user.id]]);
      statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), user.id, 'user', user.id, 'google_linked', '{}', nowIso()]]);
      try { await ctx.db.batch(statements); } catch (error) {
        if (!/unique|constraint/i.test(String(error.message || error))) throw error;
        const raced = await ctx.db.one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
        if (raced && raced.user_id !== user.id) throw httpError(409, 'حساب Google مرتبط بحساب آخر', 'google_identity_conflict');
        if (!raced && await ctx.db.one('SELECT id FROM users WHERE email=? AND id<>?', identity.email, user.id)) {
          throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
        }
        if (!raced) throw error;
      }
      return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id), 200);
    }
    if (linked) {
      const found = await ctx.db.one('SELECT * FROM users WHERE id=?', linked.user_id);
      await ctx.reactivateIfBanExpired(found);
      if (!found || found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'google_account_suspended');
      if (linked.email !== identity.email) {
        await ctx.db.run(
          'UPDATE auth_identities SET email=?, updated_at=? WHERE provider=? AND subject=?',
          identity.email, nowIso(), 'google', identity.subject,
        );
      }
      return ctx.sendAuth(found, 200);
    }
    if (await ctx.db.one('SELECT id FROM users WHERE email=?', identity.email)) {
      const error = httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.');
      error.code = 'google_account_exists';
      throw error;
    }
    // C-20 (Node parity): deleted-under-suspension Google identity/email
    // cannot re-register until the restriction expires or is cleared.
    await ctx.assertIdentityNotRestricted('google', identity.subject);
    await ctx.assertIdentityNotRestricted('email', normalizedEmailVariant(identity.email));
    // Creation requires the explicit customer/captain choice; a missing
    // role must not silently become customer (returning linked accounts
    // above keep their existing role and never reach this branch).
    const role = body.role;
    if (!['customer', 'captain'].includes(role)) throw httpError(422, 'اختر عميل أو كابتن', 'google_role_invalid');
    let referredBy = null;
    if (role === 'captain' && body.referralCode) {
      const referrer = await ctx.db.one(
        'SELECT * FROM users WHERE referral_code=?',
        (boundedTextInput(body.referralCode, 32) || '').toUpperCase(),
      );
      if (!referrer || !hasGrantedRole(referrer, 'captain')) throw httpError(422, 'راجع كود الدعوة واكتبه زي ما وصلك، أو سيبه فاضي وكمل', 'google_referral_invalid');
      referredBy = referrer.id;
    }
    const vehicleType = ctx.parseCaptainVehicleInput(body.vehicleType);
    const userId = newId('usr');
    const name = identity.name.length >= 2 ? identity.name : identity.email.split('@')[0];
    const statements = [[
      `INSERT INTO users(id,role,name,phone,email,password_hash,status,verification_status,
        vehicle_type,vehicle_plate,gender,referral_code,referred_by,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [userId, role, name, `google:${await sha256Hex(identity.subject)}`, identity.email,
        `google-only:${bytesToHex(crypto.getRandomValues(new Uint8Array(24)))}`, 'active',
        role === 'captain' ? 'pending' : 'not_required', vehicleType,
        vehiclePlateInput(body), ctx.validGender(body.gender), await uniqueReferralCode(ctx.db), referredBy, nowIso()],
    ], [
      'INSERT INTO auth_identities VALUES(?,?,?,?,?,?)',
      ['google', identity.subject, userId, identity.email, nowIso(), nowIso()],
    ]];
    if (role === 'captain') statements.push(['INSERT INTO point_wallets VALUES(?,0)', [userId]]);
    for (const doc of (role === 'captain' ? ['privacy', 'captainGuide'] : ['privacy', 'customerTerms'])) {
      statements.push(['INSERT OR IGNORE INTO consent_records VALUES(?,?,?,?,?,?)',
        [newId('con'), userId, doc, LEGAL_DOCUMENTS[doc].version, 'google_register', nowIso()]]);
    }
    statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), userId, 'user', userId, 'registered_google',
        JSON.stringify(sanitizeMetadata({ role, referredBy, legalVersions: LEGAL_DOCUMENTS })), nowIso()]]);
    try { await ctx.db.batch(statements); } catch (error) {
      // Duplicate popup/redirect exchanges can race account creation.
      // Resolve to the already-created linked account instead of a 500
      // that sends the user around the sign-in loop again. Consent/audit
      // are in the same batch, so a created account cannot fail afterwards.
      if (!/unique|constraint/i.test(String(error.message || error))) throw error;
      const raced = await ctx.db.one('SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
      if (raced) {
        const found = await ctx.db.one('SELECT * FROM users WHERE id=?', raced.user_id);
        await ctx.reactivateIfBanExpired(found);
        if (!found || found.status !== 'active') throw httpError(403, suspendedAccountMessage(found), 'google_account_suspended');
        return ctx.sendAuth(found, 200);
      }
      if (await ctx.db.one('SELECT id FROM users WHERE email=?', identity.email)) {
        throw httpError(409, 'البريد ده مسجل بحساب تاني. جرّب حساب Google مختلف.', 'google_account_exists');
      }
      throw httpError(503, 'تعذر إكمال الدخول دلوقتي. جرّب بعد لحظات.', 'google_backend_unavailable');
    }
    return ctx.sendAuth(await ctx.db.one('SELECT * FROM users WHERE id=?', userId), 201);
  }
  if ((method === 'PATCH' || method === 'POST') && ['/api/me/phone', '/api/me/profile'].includes(pathname)) {
    ctx.requireRole(SWITCHABLE_ROLES);
    const phone = body.phone ? normalizeAccountPhone(body.phone) : user.phone;
    if (body.phone && !phone) throw httpError(422, 'اكتب رقم هاتف صحيح، زي 01012345678');
    if (body.phone) {
      const variants = accountPhoneVariants(phone);
      if (await ctx.db.one(
        `SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
        ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    const gender = body.gender === undefined ? user.gender : ctx.validGender(body.gender);
    if (body.gender !== undefined && !gender) throw httpError(422, 'اختر النوع');
    const name = body.name === undefined ? user.name : (boundedTextInput(body.name, 80) ?? '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 80) throw httpError(422, 'اكتب اسمك بالكامل');
    const phoneChanged = normalizeAccountPhone(phone) !== normalizeAccountPhone(user.phone);
    const genderChanged = gender !== user.gender;
    // C-08 (Node parity): login-phone change needs step-up and cannot
    // claim a number restricted after a suspended account's deletion.
    if (phoneChanged) {
      await ctx.requireStepUp(body);
      await ctx.assertIdentityNotRestricted('phone', phone);
    }
    const guard = phoneChanged ? ctx.phoneUniquenessGuard(phone, user.id) : { sql: '', params: [] };
    const profileStatements = [[`UPDATE users SET name=?, phone=?, gender=?,
      phone_verified_at=CASE WHEN ? THEN NULL ELSE phone_verified_at END,
      phone_verification_status=CASE WHEN ? THEN 'unverified' ELSE phone_verification_status END
      WHERE id=?${guard.sql}`,
      [name, phone, gender, phoneChanged ? 1 : 0, phoneChanged ? 1 : 0, user.id, ...guard.params]]];
    if (genderChanged && hasGrantedRole(user, 'captain')) {
      // Guarded on the profile update having landed (new gender present),
      // so a phone-conflict rejection invalidates/re-verifies nothing.
      profileStatements.push([
        `UPDATE offers SET status='rejected', updated_at=? WHERE captain_id=? AND status='pending'
          AND EXISTS (SELECT 1 FROM users WHERE id=? AND gender=?)`,
        [nowIso(), user.id, user.id, gender],
      ], [
        // C-08: verified captain changing gender returns to pending review.
        `UPDATE users SET verification_status='pending',
          verification_note='تغيّر النوع؛ يلزم إعادة مراجعة التحقق', verification_reviewed_at=NULL,
          verification_reviewed_by=NULL WHERE id=? AND gender=? AND verification_status='verified'`,
        [user.id, gender],
      ]);
    }
    const profileResults = await ctx.db.batch(profileStatements);
    if (!changesOf(profileResults[0])) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    await ctx.audit(user.id, 'user', user.id, 'profile_updated', {
      genderChanged, phoneChanged,
      invalidatedOffers: profileResults[1] ? changesOf(profileResults[1]) : 0,
      reverificationRequired: profileResults[2] ? changesOf(profileResults[2]) > 0 : false,
    });
    return json(request, 200, {
      user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)),
    });
  }
  if (method === 'POST' && pathname === '/api/auth/logout') {
    if (user && body.pushToken) {
      const device = await validatePushDevice({ token: body.pushToken, platform: body.platform || 'android' });
      if (device.ok) {
        const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
        if (existing) await ctx.db.batch(pushDeviceDeletionStatements(existing.id, user.id, 'logout'));
      }
    }
    const token = sessionToken(request);
    const refresh = (nativeTokenClient(request) ? body.refreshToken : null) || refreshCookieValue(request);
    const tokenHash = token ? await sha256Hex(token) : null;
    const refreshHash = refresh ? await sha256Hex(refresh) : null;
    // Match prev_refresh_hash too (Node parity): a concurrent rotation
    // may have moved the presented refresh credential there after this
    // logout was composed; deleting only refresh_hash would silently
    // leave the rotated device session alive.
    if (tokenHash || refreshHash) await ctx.db.run(`DELETE FROM sessions
      WHERE (? IS NOT NULL AND token_hash=?)
         OR (? IS NOT NULL AND (refresh_hash=? OR prev_refresh_hash=?))`,
      tokenHash, tokenHash, refreshHash, refreshHash, refreshHash);
    if (user) await ctx.audit(user.id, 'user', user.id, 'logout', {});
    return json(request, 200, { ok: true }, { 'Set-Cookie': clearSessionCookies(request) });
  }
  if (method === 'POST' && pathname === '/api/me/active-role') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const nextRole = String(body.role || '').trim();
    const granted = switchableRoles(user);
    if (!SWITCHABLE_ROLES.includes(nextRole) || !granted.includes(nextRole)) {
      const error = httpError(403, 'هذا الدور غير ممنوح لحسابك');
      error.code = 'role_switch_not_granted';
      throw error;
    }
    const previousRole = user.role;
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const current = await ctx.db.one('SELECT * FROM sessions WHERE token_hash=?', currentHash);
    // Atomic CAS rotation first; a concurrent rotation fails retryable.
    const issued = await ctx.rotateSession({ ...user, role: nextRole }, current);
    const statements = [['UPDATE users SET active_role=? WHERE id=?', [nextRole, user.id]]];
    if (nextRole === 'captain') {
      statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [user.id]]);
      statements.push(["UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", [user.id]]);
    }
    statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
      [newId('aud'), user.id, 'user', user.id, 'role_switched',
        JSON.stringify(sanitizeMetadata({ from: previousRole, to: nextRole, baseRole: baseRole(user) })), nowIso()]]);
    await ctx.db.batch(statements);
    const updated = withEffectiveRole(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id), nextRole);
    ctx.user = updated;
    return json(request, 200,
      authPayload(request, await ctx.publicUser(updated), issued.token, issued.refreshToken,
        updated.role === 'captain' ? await ctx.pointState(updated.id) : null),
      { 'Set-Cookie': [sessionCookie(request, issued.token), refreshCookie(request, issued.refreshToken)] });
  }
  if (method === 'GET' && pathname === '/api/me') {
    ctx.requireRole(SWITCHABLE_ROLES);
    // One-time legacy migration (Node parity): Bearer-presented old
    // localStorage token returns as the HttpOnly cookie.
    const presentedBearer = bearerToken(request);
    const migrationCookies = presentedBearer && !nativeTokenClient(request)
      && sessionCookieValue(request) !== presentedBearer
      ? { 'Set-Cookie': [sessionCookie(request, presentedBearer)] } : {};
    return json(request, 200, {
      user: await ctx.publicUser(user),
      points: user.role === 'captain' ? await ctx.pointState(user.id) : null,
      notifications: await ctx.db.all(
        'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30', user.id,
      ),
      unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c,
    }, migrationCookies);
  }


  if (method === 'GET' && pathname === '/api/me/referral') {
    ctx.requireRole(['captain']);
    return json(request, 200, await ctx.myReferralSummary(user.id));
  }
  if (method === 'GET' && pathname === '/api/me/coupons') {
    ctx.requireRole(['customer','captain']);
    return json(request, 200, await ctx.myCoupons(user.id));
  }
  if (method === 'POST' && pathname === '/api/me/coupons/redeem') {
    ctx.requireRole(['customer','captain']);
    await rateLimit(ctx, request, 'coupon-redeem', user.id);
    const code = String(body.code || '').trim().toUpperCase();
    const idempotencyKey = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim() || null;
    if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) throw httpError(422, 'مفتاح منع تكرار تفعيل الكوبون غير صحيح', 'idempotency_key_invalid');
    const redeemResponse = async (redemptionId, duplicatePrevented, couponId) => {
      const fresh = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
      return json(request, 200, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId)), redemptionId, duplicatePrevented,
        ...(await ctx.myCoupons(user.id)), user: await ctx.publicUser(fresh), points: user.role === 'captain' ? await ctx.pointState(user.id) : null });
    };
    const existingRedemption = async () => idempotencyKey ? ctx.db.one(`SELECT r.id, r.coupon_id, c.code FROM coupon_redemptions r
      JOIN coupons c ON c.id=r.coupon_id WHERE r.user_id=? AND r.idempotency_key=?`, user.id, idempotencyKey) : null;
    const prior = await existingRedemption();
    if (prior) {
      if (prior.code !== code) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      return redeemResponse(prior.id, true, prior.coupon_id);
    }
    await ctx.assertIncidentOpen('coupons');
    const coupon = await ctx.db.one('SELECT * FROM coupons WHERE code=?', code);
    const now = Date.now();
    if (!coupon) throw httpError(404, 'راجع كود الكوبون واكتبه زي ما وصلك؛ لو لسه مش شغال كلّم خدمة العملاء', 'coupon_not_found');
    if (coupon.created_by === user.id) throw httpError(403, 'لا يمكنك تفعيل كوبون أنشأته بنفسك', 'financial_self_dealing_forbidden');
    if (!coupon.active) throw httpError(409, 'الكوبون ده متوقف دلوقتي ومش هيتفعل', 'coupon_inactive');
    if (coupon.starts_at && Date.parse(coupon.starts_at) > now) throw httpError(409, 'الكوبون ده لسه ما بدأش', 'coupon_not_started');
    if (coupon.expires_at && Date.parse(coupon.expires_at) <= now) throw httpError(409, 'الكوبون ده انتهى ومش هيتفعل', 'coupon_expired');
    if (coupon.audience !== 'both' && coupon.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
    // Node parity: never consume a slot for a reward this active mode
    // cannot spend; the atomic INSERT below repeats the same guard.
    const usableRole = coupon.reward_type === 'fare_credit' ? 'customer' : 'captain';
    if (user.role !== usableRole) {
      throw httpError(403, usableRole === 'customer'
        ? 'رصيد الأجرة بيُستخدم في وضع العميل؛ بدّل لوضع العميل لو متاح عندك وفعّل الكوبون هناك'
        : 'المكافأة دي بتُستخدم في وضع الكابتن؛ بدّل لوضع الكابتن لو متاح عندك وفعّل الكوبون هناك',
      'coupon_reward_role_mismatch');
    }
    const redemptionId = newId('coupon_redemption');
    const stamp = nowIso();
    // Atomic guard inside the INSERT ... SELECT itself (not only the JS
    // pre-check above): if the coupon is deactivated, edited to start later,
    // expires, or its audience changes between the pre-check and this D1
    // batch, the redemption row simply does not land and every reward
    // statement below (guarded on that row, amounts read from it) is a no-op.
    const statements = [[
      `INSERT INTO coupon_redemptions(id,coupon_id,user_id,reward_type,amount,idempotency_key,created_at)
       SELECT ?, id, ?, reward_type, amount, ?, ? FROM coupons
       WHERE id=? AND active=1
         AND (starts_at IS NULL OR starts_at <= ?)
         AND (expires_at IS NULL OR expires_at > ?)
         AND (audience='both' OR audience=?) AND (created_by IS NULL OR created_by<>?)
         AND ((reward_type='fare_credit' AND ?='customer') OR (reward_type<>'fare_credit' AND ?='captain'))
         AND (max_redemptions IS NULL OR redemption_count < max_redemptions)
         AND (SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_id=? AND user_id=?) < per_user_limit
         AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM coupon_redemptions WHERE user_id=? AND idempotency_key=?))`,
      [redemptionId, user.id, idempotencyKey, stamp, coupon.id, stamp, stamp, user.role, user.id, user.role, user.role, coupon.id, user.id, idempotencyKey, user.id, idempotencyKey],
    ], [
      `UPDATE coupons SET redemption_count=redemption_count+1, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=?)`,
      [stamp, coupon.id, redemptionId],
    ],
    [`UPDATE users SET fee_exempt_orders=fee_exempt_orders+(SELECT amount FROM coupon_redemptions WHERE id=?)
      WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=? AND reward_type='fee_exempt_orders')`,
      [redemptionId, user.id, redemptionId]],
    [`INSERT INTO point_wallets(captain_id,balance)
      SELECT ?, amount FROM coupon_redemptions WHERE id=? AND reward_type='negotiation_points'
      ON CONFLICT(captain_id) DO UPDATE SET balance=balance+excluded.balance`,
      [user.id, redemptionId]],
    [`UPDATE users SET fare_credit_balance=fare_credit_balance+(SELECT amount FROM coupon_redemptions WHERE id=?)
      WHERE id=? AND EXISTS (SELECT 1 FROM coupon_redemptions WHERE id=? AND reward_type='fare_credit')`,
      [redemptionId, user.id, redemptionId]],
    [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
      SELECT ?,?,NULL,'coupon_'||reward_type,CASE WHEN reward_type='fare_credit' THEN amount ELSE 0 END,?,
        json_object('couponId',coupon_id,'platformFunded',CASE WHEN reward_type='fare_credit' THEN json('true') ELSE json('false') END,'unit',CASE WHEN reward_type='fare_credit' THEN 'EGP' ELSE reward_type END,'rewardAmount',amount,'monetaryAmount',CASE WHEN reward_type='fare_credit' THEN amount ELSE 0 END),?
      FROM coupon_redemptions WHERE id=?`,
      [newId('led'), user.id, `coupon_redemption:${redemptionId}`, stamp, redemptionId]],
    [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
      SELECT ?,?,'coupon',coupon_id,'redeemed',
        json_object('redemptionId',id,'rewardType',reward_type,'amount',amount),?
      FROM coupon_redemptions WHERE id=?`,
      [newId('aud'), user.id, stamp, redemptionId]]];
    let results;
    try { results = await ctx.db.batch(statements); } catch (error) {
      const raced = await existingRedemption();
      if (raced?.code === code) return redeemResponse(raced.id, true, raced.coupon_id);
      if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      throw error;
    }
    if (!changesOf(results[0])) {
      const raced = await existingRedemption();
      if (raced?.code === code) return redeemResponse(raced.id, true, raced.coupon_id);
      if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم مع كوبون مختلف', 'idempotency_key_conflict');
      // The atomic guard rejected the insert: classify from the fresh row
      // (expiry/start/audience may have changed after the pre-check).
      const fresh = await ctx.db.one('SELECT * FROM coupons WHERE id=?', coupon.id);
      const failNow = Date.now();
      if (!fresh) throw httpError(404, 'راجع كود الكوبون واكتبه زي ما وصلك؛ لو لسه مش شغال كلّم خدمة العملاء', 'coupon_not_found');
      if (!fresh.active) throw httpError(409, 'الكوبون ده متوقف دلوقتي ومش هيتفعل', 'coupon_inactive');
      if (fresh.starts_at && Date.parse(fresh.starts_at) > failNow) throw httpError(409, 'الكوبون ده لسه ما بدأش', 'coupon_not_started');
      if (fresh.expires_at && Date.parse(fresh.expires_at) <= failNow) throw httpError(409, 'الكوبون ده انتهى ومش هيتفعل', 'coupon_expired');
      if (fresh.audience !== 'both' && fresh.audience !== user.role) throw httpError(403, 'الكوبون ده مش مخصص لنوع حسابك');
      const freshUsableRole = fresh.reward_type === 'fare_credit' ? 'customer' : 'captain';
      if (user.role !== freshUsableRole) {
        throw httpError(403, freshUsableRole === 'customer'
          ? 'رصيد الأجرة بيُستخدم في وضع العميل؛ بدّل لوضع العميل لو متاح عندك وفعّل الكوبون هناك'
          : 'المكافأة دي بتُستخدم في وضع الكابتن؛ بدّل لوضع الكابتن لو متاح عندك وفعّل الكوبون هناك',
        'coupon_reward_role_mismatch');
      }
      const mine = await ctx.db.one('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id=? AND user_id=?', coupon.id, user.id);
      throw httpError(409, mine.c >= fresh.per_user_limit ? 'استخدمت الكوبون ده قبل كده' : 'خلصت مرات استخدام الكوبون', mine.c >= fresh.per_user_limit ? 'coupon_per_user_limit' : 'coupon_exhausted');
    }
    // Shared normalized phone/email with another redeemer of the same
    // coupon: review signal only (families share phones), redemption
    // stands and nobody is auto-penalized.
    const myPhone = normalizeAccountPhone(user.phone);
    const myEmail = normalizedEmailVariant(user.email);
    const linked = (await ctx.db.all(`SELECT DISTINCT u.id,u.phone,u.email FROM coupon_redemptions r
      JOIN users u ON u.id=r.user_id WHERE r.coupon_id=? AND r.user_id<>? LIMIT 50`,
      coupon.id, user.id))
      .find((other) => (myPhone && normalizeAccountPhone(other.phone) === myPhone)
        || (myEmail && normalizedEmailVariant(other.email) === myEmail));
    if (linked) {
      await ctx.recordFraudSignal({ userId: user.id, relatedUserId: linked.id,
        type: 'coupon_shared_identity', hashValue: `${coupon.id}:${myPhone || myEmail}`,
        severity: 'medium', details: { couponId: coupon.id },
        flagReason: 'coupon_shared_identity_review' });
    }
    if (coupon.reward_type === 'negotiation_points') {
      await ctx.offsetHeldPoints(user.id, coupon.amount, user.id, `coupon_redemption:${redemptionId}`);
    }
    await ctx.notify(user.id, 'تم تفعيل الكوبون', coupon.title);
    return redeemResponse(redemptionId, false, coupon.id);
  }
  if(method==='POST'&&pathname==='/api/me/consent'){ctx.requireRole(['customer','captain']);const versions=body.versions||{};const before=await ctx.consentState(user);for(const d of before.required)if(versions[d]!==LEGAL_DOCUMENTS[d].version)throw httpError(409,'تغيرت نسخة البنود، راجعها ثم وافق على النسخة الحالية');await ctx.recordConsent(user.id,user.role,'profile');await ctx.audit(user.id,'consent',user.id,'accepted_current_versions',{versions});return json(request,200,{consent:await ctx.consentState(user)});}
  // Withdraw one current legal consent (Node parity): own account only,
  // reason optional, deletes only the current-version record so the
  // gate stops service use until re-acceptance; no data is deleted and
  // reads/export/delete/support stay open. Refused during an active order.
  if(method==='POST'&&pathname==='/api/me/consent/withdraw'){ctx.requireRole(['customer','captain']);const document=typeof body.document==='string'?body.document:'';const reason=body.reason===undefined||body.reason===null?'':body.reason;if(typeof reason!=='string'||reason.trim().length>160)throw httpError(422,'السبب اختياري، ولو كتبته خليه قصير','consent_reason_invalid');const state=await ctx.consentState(user);if(!state.required.includes(document))throw httpError(422,'الموافقة دي مش من موافقات حسابك','consent_document_unknown');if(state.missing.includes(document))throw httpError(409,'الموافقة دي مش سارية أصلًا','consent_not_active');const activeOrder=await ctx.db.one("SELECT id FROM orders WHERE (customer_id=? OR captain_id=?) AND status NOT IN ('completed','cancelled') LIMIT 1",user.id,user.id);if(activeOrder)throw httpError(409,'عندك طلب شغال، خلّصه الأول وبعدين اسحب الموافقة','consent_active_order');const version=LEGAL_DOCUMENTS[document].version;await ctx.db.run('DELETE FROM consent_records WHERE user_id=? AND document=? AND version=?',user.id,document,version);await ctx.audit(user.id,'consent',user.id,'withdrawn_current_version',{document,version,...(reason.trim()?{reason:reason.trim()}:{})});return json(request,200,{consent:await ctx.consentState(user)});}
  if(method==='GET'&&pathname==='/api/me/complaints'){ctx.requireRole(SWITCHABLE_ROLES);const rows=await ctx.db.all('SELECT * FROM complaints WHERE reporter_id=? ORDER BY created_at DESC LIMIT 100',user.id);return json(request,200,{complaints:rows.map(c=>ctx.complaintView(c))});}
  if(method==='GET'&&pathname==='/api/me/export'){ctx.requireRole(SWITCHABLE_ROLES);await rateLimit(ctx, request,'export',user.id);await ctx.requireStepUp({});const payload=await ctx.accountExport(user);await ctx.audit(user.id,'user',user.id,'data_exported',{orders:payload.orders.length,complete:payload.exportMeta.complete,truncated:payload.exportMeta.truncated});return json(request,200,payload,{'Content-Disposition':'attachment; filename="ingobia-my-data.json"','Cache-Control':'no-store'});}
  if (method === 'POST' && pathname === '/api/me/delete-account') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'account-delete', user.id);
    if (String(body.confirmation || '') !== 'حذف حسابي') throw httpError(422, 'اكتب «حذف حسابي» للتأكيد');
    // C-20 (Node parity): typed phrase + long-lived session is not enough.
    await ctx.requireStepUp(body);
    const blockers = await ctx.deletionBlockers(user);
    if (blockers.length) {
      const e = httpError(409, blockers[0].message, blockers[0].code); e.blockers = blockers; throw e;
    }
    const freshUser = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
    if (!freshUser || freshUser.status !== 'active') {
      throw httpError(409, 'الحساب لم يعد نشطًا', 'account_not_active');
    }
    // C-20 anti-abuse hashes (Node parity), computed before the batch.
    const restrictionUntil = [freshUser.order_suspended_until, freshUser.trust_order_suspended_until,
      freshUser.trust_probation_until, freshUser.ban_until]
      .filter((v) => v && Date.parse(v) > Date.now()).sort().pop() || null;
    const identityHashes = [];
    if (restrictionUntil || (freshUser.trust_restriction && freshUser.trust_restriction !== 'none')) {
      const canonicalPhone = normalizeAccountPhone(freshUser.phone);
      if (canonicalPhone) identityHashes.push(await ctx.deletedIdentityHash('phone', canonicalPhone));
      if (freshUser.email) {
        identityHashes.push(await ctx.deletedIdentityHash('email', normalizedEmailVariant(freshUser.email)));
      }
      for (const row of await ctx.db.all(
        "SELECT subject FROM auth_identities WHERE user_id=? AND provider='google'", user.id)) {
        identityHashes.push(await ctx.deletedIdentityHash('google', row.subject));
      }
    }
    const ordersRedacted = (await ctx.db.one(
      'SELECT COUNT(*) c FROM orders WHERE customer_id=? OR captain_id=?', user.id, user.id)).c;
    const pendingOffersRejected = (await ctx.db.one(
      "SELECT COUNT(*) c FROM offers WHERE captain_id=? AND status='pending'", user.id)).c;
    const stamp = nowIso();
    const claimId = newId('aud');
    // C-20 atomic guard: the first statement is a claim (the deletion
    // audit row) that only lands if the account is still active and no
    // blocker exists *inside the batch*; every destructive statement is
    // guarded on that claim, so a race-created order/complaint/thread/
    // balance makes the whole deletion a no-op instead of orphaning it.
    const guard = 'EXISTS (SELECT 1 FROM audit_log WHERE id=? AND action=\'account_deleted_anonymized\')';
    const g = (sql, params) => [`${sql} AND ${guard}`, [...params, claimId]];
    const statements = [
      [`INSERT INTO audit_log SELECT ?,?,?,?,?,?,?
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND status='active')
          AND NOT EXISTS (SELECT 1 FROM orders WHERE (customer_id=? OR captain_id=?)
            AND status NOT IN ('completed','cancelled'))
          AND NOT EXISTS (SELECT 1 FROM complaints WHERE (reporter_id=? OR against_id=?)
            AND status NOT IN ('proven','rejected','resolved'))
          AND NOT EXISTS (SELECT 1 FROM support_threads WHERE user_id=? AND status<>'closed')
          AND NOT EXISTS (SELECT 1 FROM point_purchases WHERE captain_id=?
            AND status IN ('pending','disputed'))
          AND NOT EXISTS (SELECT 1 FROM users WHERE id=?
            AND (fare_credit_balance<>0 OR fee_exempt_orders<>0))
          AND NOT EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=? AND balance<>0)
          AND NOT EXISTS (SELECT 1 FROM fee_exemptions WHERE user_id=? AND status='active'
            AND (expires_at IS NULL OR expires_at>?)
            AND (kind<>'orders' OR orders_remaining>0))`,
        [claimId, user.id, 'user', user.id, 'account_deleted_anonymized',
          JSON.stringify({ retained: 'order_financial_audit_records', ordersRedacted, pendingOffersRejected }), stamp,
          user.id, user.id, user.id, user.id, user.id, user.id, user.id, user.id, user.id,
          user.id, stamp]],
      // Node parity: pending offers die with the account and affected
      // customer-decision orders recompute from remaining offers.
      g("UPDATE offers SET status='rejected', updated_at=? WHERE captain_id=? AND status='pending'",
        [stamp, user.id]),
      g(`UPDATE orders SET status=CASE
          WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending' AND kind='negotiate') THEN 'negotiating'
          WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending') THEN 'offers_available'
          ELSE 'published' END, updated_at=?
        WHERE status IN ('published','offers_available','negotiating','awaiting_customer_approval')
          AND id IN (SELECT order_id FROM offers WHERE captain_id=?)`,
        [stamp, user.id]),
      g('DELETE FROM notification_deliveries WHERE (user_id=? OR device_id IN (SELECT id FROM push_devices WHERE user_id=?) OR notification_id IN (SELECT id FROM notifications WHERE user_id=?))',
        [user.id, user.id, user.id]),
      g('DELETE FROM notifications WHERE user_id=?', [user.id]),
      g('DELETE FROM push_devices WHERE user_id=?', [user.id]),
      g('DELETE FROM sessions WHERE user_id=?', [user.id]),
      g('DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)', [user.id]),
      g('DELETE FROM support_thread_events WHERE thread_id IN (SELECT id FROM support_threads WHERE user_id=?)', [user.id]),
      g('DELETE FROM support_threads WHERE user_id=?', [user.id]),
      g("UPDATE support_thread_events SET actor_id='deleted-account', actor_role='deleted' WHERE actor_id=?", [user.id]),
      g('UPDATE support_thread_events SET assignee_id=NULL WHERE assignee_id=?', [user.id]),
      g('DELETE FROM team_task_sessions WHERE user_id=?', [user.id]),
      g("UPDATE support_messages SET sender_id='deleted-account', sender_role='deleted', body='[رسالة من حساب محذوف]' WHERE sender_id=?", [user.id]),
      g('UPDATE support_threads SET assigned_to=NULL, assigned_at=NULL WHERE assigned_to=?', [user.id]),
      g('DELETE FROM auth_identities WHERE user_id=?', [user.id]),
      g('DELETE FROM saved_passengers WHERE owner_id=?', [user.id]),
      g('DELETE FROM saved_addresses WHERE owner_id=?', [user.id]),
      g('DELETE FROM captain_documents WHERE captain_id=?', [user.id]),
      g('DELETE FROM rank_history WHERE captain_id=?', [user.id]),
      g('DELETE FROM phone_verification_challenges WHERE user_id=?', [user.id]),
      g('DELETE FROM point_wallets WHERE captain_id=? AND balance=0', [user.id]),
      // C-20 counterparty-PII redaction whichever side deletes (Node parity).
      g(`UPDATE orders SET place_name='[محذوف]',pickup_address='[محذوف]',dropoff_address='[محذوف]',
        pickup_lat=NULL,pickup_lng=NULL,dropoff_lat=NULL,dropoff_lng=NULL,
        pickup_pin_confirmed=0,dropoff_pin_confirmed=0,pickup_accuracy=NULL,dropoff_accuracy=NULL,
        details='[محذوف]',quantity=NULL,notes=NULL,substitute_text=NULL,approved_substitute_text=NULL,stops=NULL,
        passenger_name=NULL,passenger_phone=NULL,passenger_relationship=NULL,
        recipient_name=NULL,recipient_phone=NULL,invoice_data=NULL
        WHERE (customer_id=? OR captain_id=?)`, [user.id, user.id]),
      g("UPDATE complaints SET details='[محذوف]' WHERE reporter_id=?", [user.id]),
      g('UPDATE ratings SET comment=NULL,tags=NULL WHERE rater_id=?', [user.id]),
      ...identityHashes.map((hash) => [
        `INSERT INTO deleted_identity_hashes(identity_hash,reason,restricted_until,created_at,updated_at)
          SELECT ?,?,?,?,? WHERE ${guard}
          ON CONFLICT(identity_hash) DO UPDATE SET
            reason=excluded.reason,
            restricted_until=CASE WHEN deleted_identity_hashes.restricted_until IS NULL
              OR (excluded.restricted_until IS NOT NULL
                AND excluded.restricted_until>deleted_identity_hashes.restricted_until)
              THEN excluded.restricted_until ELSE deleted_identity_hashes.restricted_until END,
            updated_at=excluded.updated_at`,
        [hash, 'deleted_under_restriction', restrictionUntil, stamp, stamp, claimId]]),
      g(`UPDATE users SET name='حساب محذوف',phone=?,email=NULL,password_hash=?,status='deleted',deleted_at=?,
        vehicle_type=NULL,vehicle_plate=NULL,gender=NULL,verification_document_reference=NULL,verification_note=NULL,
        verification_reviewed_at=NULL,verification_reviewed_by=NULL,referral_code=NULL,referred_by=NULL,
        order_suspended_until=NULL,suspension_reason=NULL,trust_order_suspended_until=NULL,
        trust_order_suspension_reason=NULL,trust_probation_until=NULL,trust_restriction='none',
        trust_restriction_reason=NULL,phone_verified_at=NULL,phone_verification_status='unverified',
        multi_role_enabled=0,granted_roles=NULL,granted_role_expiries=NULL,active_role=NULL,
        notification_preferences=NULL,profile_photo_visibility='hidden',avatar3d_id=NULL WHERE id=? AND status='active'`,
        [`deleted:${user.id}`, `deleted:${bytesToHex(crypto.getRandomValues(new Uint8Array(24)))}`, stamp, user.id]),
    ];
    const deleteResults = await ctx.db.batch(statements);
    if (!changesOf(deleteResults[0])) {
      const freshBlockers = await ctx.deletionBlockers(user);
      const e = httpError(409, freshBlockers[0]?.message || 'لا يمكن حذف الحساب الآن',
        freshBlockers[0]?.code || 'account_deletion_blocked');
      e.blockers = freshBlockers; throw e;
    }
    return json(request, 200, { ok: true, deleted: true },
      { 'Set-Cookie': clearSessionCookies(request), 'Cache-Control': 'no-store' });
  }
  if(pathname==='/api/me/documents'&&method==='GET'){
    ctx.requireRole(['captain']);
    const state=await ctx.captainDocumentState(user);
    const rows=await ctx.db.all('SELECT * FROM captain_documents WHERE captain_id=? ORDER BY created_at DESC,id DESC',user.id);
    return json(request,200,{uploadsEnabled:ctx.captainDocumentUploadsEnabled(),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete,documents:rows.map(d=>ctx.captainDocumentView(d))});
  }
  if(pathname==='/api/me/documents'&&method==='POST'){
    ctx.requireRole(['captain']);
    if(!ctx.captainDocumentUploadsEnabled()){const e=httpError(503,'رفع صور المستندات غير مفعل بعد');e.code='document_uploads_not_enabled';throw e;}
    await rateLimit(ctx, request,'captain-document-upload',user.id);
    const doc=await ctx.validateCaptainDocument(body);const docId=newId('doc');
    await ctx.expireCaptainDocuments(user.id);
    const duplicate=await ctx.db.one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1",user.id,doc.sha256);
    if(duplicate)throw ctx.captainDocumentDuplicateError(duplicate,doc.type);
    const quota=await ctx.db.one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL',user.id);
    if(quota.c>=24||quota.bytes+doc.sizeBytes>16000000){
      const e=httpError(413,'وصلت لحد صور المستندات المحفوظة؛ تواصل مع الدعم قبل رفع صور إضافية');
      e.code='captain_document_quota_exceeded';throw e;
    }
    const replaced=await ctx.db.all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'",user.id,doc.type);
    const requiredDocument=ctx.isRequiredCaptainDocumentType(user.vehicle_type,doc.type);
    const stamp=nowIso();
    // Guarded insert first: a concurrent upload of the same file wins once;
    // the loser inserts nothing and supersedes/un-verifies nothing. The
    // retained count/bytes quota is part of the same guarded INSERT
    // (C-12), so parallel uploads cannot both pass a stale pre-check.
    await ctx.db.batch([
      [`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,uploaded_by,submission_source,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded')
          AND (SELECT COUNT(*) FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL) < 24
          AND (SELECT COALESCE(SUM(size_bytes),0) FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL) + ? <= 16000000`,
        [docId,user.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,user.id,'captain',stamp,stamp,user.id,doc.sha256,user.id,user.id,doc.sizeBytes]],
      ["UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded' AND id<>? AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[stamp,stamp,user.id,doc.type,docId,docId]],
      ...(requiredDocument?[
        ["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[user.id,docId]],
        ["UPDATE offers SET status='rejected',updated_at=? WHERE captain_id=? AND status='pending' AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[stamp,user.id,docId]],
      ]:[]),
    ]);
    const landed=await ctx.db.one('SELECT id FROM captain_documents WHERE id=?',docId);
    if(!landed){
      const raced=await ctx.db.one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1",user.id,doc.sha256);
      if(raced)throw ctx.captainDocumentDuplicateError(raced,doc.type);
      const e=httpError(413,'وصلت لحد صور المستندات المحفوظة؛ تواصل مع الدعم قبل رفع صور إضافية');
      e.code='captain_document_quota_exceeded';throw e;
    }
    await ctx.destroyCaptainDocumentImages(user.id);
    await ctx.audit(user.id,'captain_document',docId,'uploaded',{documentType:doc.type,sizeBytes:doc.sizeBytes,sha256:doc.sha256,imageWidth:doc.width,imageHeight:doc.height,supersededDocumentIds:replaced.map(row=>row.id),supersededStatuses:replaced.map(row=>row.status)});
    // Same identity-document file on another captain account: strong
    // link for human review; upload not blocked, nobody auto-penalized.
    const crossAccount=await ctx.db.one(`SELECT captain_id FROM captain_documents
      WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired')
      ORDER BY created_at LIMIT 1`,doc.sha256,user.id);
    if(crossAccount){
      await ctx.recordFraudSignal({userId:user.id,relatedUserId:crossAccount.captain_id,
        type:'shared_identity_document',hashValue:doc.sha256,severity:'high',
        details:{documentType:doc.type,crossAccount:true},
        flagReason:'captain_document_shared_across_accounts'});
    }
    const state=await ctx.captainDocumentState(await ctx.db.one('SELECT * FROM users WHERE id=?',user.id));
    return json(request,201,{document:ctx.captainDocumentView(await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete});
  }
  const ownDocument=pathname.match(/^\/api\/me\/documents\/([^/]+)$/);
  if(ownDocument&&method==='DELETE'){
    ctx.requireRole(['captain']);
    await ctx.expireCaptainDocuments(user.id);
    const doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',ownDocument[1],user.id);
    if(!doc)throw httpError(404,'المستند غير موجود');
    const statements=[['DELETE FROM captain_documents WHERE id=? AND captain_id=?',[doc.id,user.id]]];
    if(['approved','pending'].includes(doc.status)&&ctx.isRequiredCaptainDocumentType(user.vehicle_type,doc.document_type))statements.push(
      ["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",[user.id]],
      ["UPDATE offers SET status='rejected',updated_at=? WHERE captain_id=? AND status='pending'",[nowIso(),user.id]],
    );
    await ctx.db.batch(statements);
    await ctx.audit(user.id,'captain_document',doc.id,'deleted_by_owner',{documentType:doc.document_type,previousStatus:doc.status});
    return json(request,200,{ok:true});
  }
  if (pathname === '/api/me/notification-preferences' && method === 'PUT') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const validated = validateNotificationPreferencesInput(body);
    if (!validated.ok) throw httpError(422, 'اختيارات الإشعارات غير صحيحة', validated.code);
    const preferences = { ...normalizeNotificationPreferences(user.notification_preferences), ...validated.patch };
    await ctx.db.run('UPDATE users SET notification_preferences=? WHERE id=?', JSON.stringify(preferences), user.id);
    await ctx.audit(user.id, 'user', user.id, 'notification_preferences_updated', { preferences });
    return json(request, 200, { notificationPreferences: preferences });
  }
  if (pathname === '/api/me/profile-presentation' && method === 'PATCH') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const validated = validateProfilePresentationInput(body);
    if (!validated.ok) throw httpError(422, 'اختيارات عرض البروفايل غير صحيحة', validated.code);
    const patch = validated.patch;
    const statements = [];
    if (patch.profilePhotoVisibility !== undefined) {
      statements.push(['UPDATE users SET profile_photo_visibility=? WHERE id=?', [patch.profilePhotoVisibility, user.id]]);
    }
    if (patch.avatar3dId !== undefined) {
      statements.push(['UPDATE users SET avatar3d_id=? WHERE id=?', [patch.avatar3dId, user.id]]);
    }
    await ctx.db.batch(statements);
    await ctx.audit(user.id, 'user', user.id, 'profile_presentation_updated', { ...patch });
    const fresh = await ctx.db.one('SELECT profile_photo_visibility, avatar3d_id FROM users WHERE id=?', user.id);
    return json(request, 200, { profilePresentation: {
      profilePhotoVisibility: PROFILE_PHOTO_VISIBILITIES.includes(fresh.profile_photo_visibility)
        ? fresh.profile_photo_visibility : 'hidden',
      avatar3dId: fresh.avatar3d_id || null } });
  }
  if (pathname === '/api/me/notifications' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const unreadOnly = url.searchParams.get('unread') === '1';
    const rows = await ctx.db.all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND is_read=0' : ''} ORDER BY created_at DESC LIMIT 100`, user.id);
    return json(request, 200, { notifications: rows, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }
  if (pathname === '/api/me/notifications/read-all' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE user_id=? AND is_read=0', nowIso(), user.id);
    return json(request, 200, { ok: true, unreadNotifications: 0 });
  }
  const notificationRead = pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
  if (notificationRead && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const row = await ctx.db.one('SELECT * FROM notifications WHERE id=? AND user_id=?', notificationRead[1], user.id);
    if (!row) throw httpError(404, 'الإشعار غير موجود');
    await ctx.db.run('UPDATE notifications SET is_read=1, read_at=COALESCE(read_at,?) WHERE id=?', nowIso(), row.id);
    return json(request, 200, { ok: true, unreadNotifications: (await ctx.db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', user.id)).c });
  }

  if (method === 'POST' && pathname === '/api/me/phone/verification/start') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const phoneE164 = normalizeEgyptPhone(body.phone || user.phone);
    if (!phoneE164) throw httpError(422, 'اكتب رقم هاتف مصري صحيح');
    if (phoneE164 !== normalizeAccountPhone(user.phone)) {
      // C-08 (Node parity): a different number replaces the login
      // identity; gate challenge creation with step-up.
      await ctx.requireStepUp(body);
      await ctx.assertIdentityNotRestricted('phone', phoneE164);
      const variants = accountPhoneVariants(phoneE164);
      if (await ctx.db.one(
        `SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
        ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    await rateLimit(ctx, request, 'phone-verification', user.id);
    // Target-number limits (Node parity): many accounts cannot aim OTP
    // sends at one victim number, whatever account/network they use.
    const targetSubject = `phone:${(await sha256Hex(phoneE164)).slice(0, 32)}`;
    await rateLimit(ctx, request, 'phone-verification-target', targetSubject);
    await rateLimit(ctx, request, 'phone-verification-target-daily', targetSubject);
    const status = ctx.providers.phoneVerification;
    const challengeId = newId('phv');
    const expiresAt = new Date(Date.now() + status.codeTtlSeconds * 1000).toISOString();
    await ctx.db.batch([
      ["UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE user_id=? AND status IN ('pending','pending_provider')", [nowIso(), user.id]],
      [`INSERT INTO phone_verification_challenges
        (id,user_id,phone_e164,phone_hash,code_hash,provider,status,attempts,max_attempts,expires_at,created_at,updated_at)
        VALUES(?,?,?,?,NULL,?,'pending_provider',0,?,?,?,?)`,
        [challengeId, user.id, phoneE164, await sha256Hex(`${env.PHONE_VERIFICATION_PEPPER || ''}:${phoneE164}`),
          status.provider, status.maxAttempts, expiresAt, nowIso(), nowIso()]],
      ["UPDATE users SET phone_verification_status='pending_provider' WHERE id=?", [user.id]],
    ]);
    await ctx.audit(user.id, 'phone_verification', challengeId, 'created_pending_provider', { provider: status.provider, configured: status.configured });
    return json(request, 202, { challenge: { id: challengeId, status: 'pending_provider', expiresAt, provider: status.provider },
      message: status.configured ? 'طلب التحقق مسجل بانتظار تفعيل مزود الرسائل.' : 'طلب التحقق مسجل بانتظار مراجعة الإدارة؛ لم يُرسل رمز بعد.' });
  }
  if (method === 'POST' && pathname === '/api/me/phone/verification/verify') {
    ctx.requireRole(SWITCHABLE_ROLES); await rateLimit(ctx, request, 'phone-verification', user.id);
    const challenge = await ctx.db.one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?', String(body.challengeId || ''), user.id);
    if (!challenge) throw httpError(404, 'طلب التحقق غير موجود');
    if (challenge.status === 'verified'
      && normalizeAccountPhone(user.phone) === challenge.phone_e164 && user.phone_verified_at) {
      return json(request, 200, { ok: true, status: 'verified' });
    }
    if (!['pending', 'pending_provider'].includes(challenge.status)) {
      throw httpError(409, 'طلب التحقق لم يعد مفتوحًا؛ ابدأ طلبًا جديدًا', 'phone_challenge_not_pending');
    }
    if (!challenge.code_hash) { const e = httpError(409, 'لم يُرسل رمز تحقق بعد'); e.code = 'verification_not_sent'; throw e; }
    if (new Date(challenge.expires_at) <= new Date()) {
      await ctx.db.run("UPDATE phone_verification_challenges SET status='expired', updated_at=? WHERE id=?", nowIso(), challenge.id);
      throw httpError(410, 'انتهت صلاحية رمز التحقق');
    }
    if (challenge.attempts >= challenge.max_attempts) throw httpError(429, 'تجاوزت محاولات التحقق');
    const expected = await sha256Hex(`${env.PHONE_VERIFICATION_PEPPER || ''}:${challenge.id}:${challenge.phone_e164}:${String(body.code || '').trim()}`);
    if (expected !== challenge.code_hash) {
      // Atomic attempt accounting (Node parity).
      await ctx.db.run(`UPDATE phone_verification_challenges SET attempts=attempts+1,
        status=CASE WHEN attempts+1>=max_attempts THEN 'failed' ELSE status END, updated_at=?
        WHERE id=? AND status IN ('pending','pending_provider') AND attempts<max_attempts`,
        nowIso(), challenge.id);
      throw httpError(422, 'اكتب رمز التحقق زي ما وصلك في الرسالة');
    }
    await ctx.assertIdentityNotRestricted('phone', challenge.phone_e164);
    const stamp = nowIso();
    const guard = ctx.phoneUniquenessGuard(challenge.phone_e164, user.id);
    // User update first, guarded on canonical uniqueness (any spelling)
    // and on the challenge still being open/unexpired; the challenge
    // claim is guarded on that update having landed. A number claimed by
    // another account rejects with 409 and leaves the challenge pending,
    // never a UNIQUE 500 (C-08).
    const verifyResults = await ctx.db.batch([
      [`UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified'
        WHERE id=?${guard.sql}
          AND EXISTS (SELECT 1 FROM phone_verification_challenges
            WHERE id=? AND user_id=? AND status IN ('pending','pending_provider') AND expires_at>?)`,
        [challenge.phone_e164, stamp, user.id, ...guard.params, challenge.id, user.id, stamp]],
      [`UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=?
        WHERE id=? AND user_id=? AND status IN ('pending','pending_provider')
          AND EXISTS (SELECT 1 FROM users WHERE id=? AND phone=? AND phone_verified_at=?)`,
        [stamp, stamp, challenge.id, user.id, user.id, challenge.phone_e164, stamp]],
    ]);
    if (!changesOf(verifyResults[0])) {
      const fresh = await ctx.db.one(
        'SELECT status,expires_at FROM phone_verification_challenges WHERE id=?', challenge.id);
      if (!fresh || !['pending', 'pending_provider'].includes(fresh.status)
        || Date.parse(fresh.expires_at) <= Date.now()) {
        throw httpError(409, 'طلب التحقق لم يعد مفتوحًا؛ ابدأ طلبًا جديدًا', 'phone_challenge_not_pending');
      }
      throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    await ctx.audit(user.id, 'phone_verification', challenge.id, 'verified', { method: 'otp' });
    return json(request, 200, { ok: true, status: 'verified', user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)) });
  }
  if (method === 'POST' && pathname === '/api/me/push-devices') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const device = await validatePushDevice(body);
    if (!device.ok) throw httpError(422, device.error);
    await rateLimit(ctx, request, 'fcm-device', user.id);
    const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=?', device.tokenHash);
    const deviceId = existing?.id || newId('dev');
    const activeDevices = await ctx.db.all(
      "SELECT id FROM push_devices WHERE user_id=? AND status='active' AND id<>? ORDER BY last_seen_at ASC, created_at ASC, id ASC",
      user.id, deviceId);
    const pruneStatements = activeDevices
      .slice(0, Math.max(0, activeDevices.length - (MAX_ACTIVE_PUSH_DEVICES - 1)))
      .flatMap((old) => pushDeviceDeletionStatements(old.id, user.id, 'device_cap_pruned'));
    if (existing && existing.user_id !== user.id) {
      // Token rebind (shared device / account switch): prior owner's queued
      // pushes must never reach this device under the new account.
      await ctx.db.batch([
        ...pruneStatements,
        [`UPDATE notification_deliveries SET status='cancelled', next_attempt_at=NULL,
          last_error='device_rebound', updated_at=? WHERE device_id=? AND user_id<>?
          AND status IN ('pending','pending_provider')`, [nowIso(), deviceId, user.id]],
        ["UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
          [user.id, device.platform, device.token, nowIso(), nowIso(), deviceId]],
      ]);
    } else if (existing) await ctx.db.batch([...pruneStatements, ["UPDATE push_devices SET user_id=?, platform=?, token=?, status='active', last_seen_at=?, updated_at=? WHERE id=?",
      [user.id, device.platform, device.token, nowIso(), nowIso(), deviceId]]]);
    else await ctx.db.batch([...pruneStatements, [`INSERT INTO push_devices (id,user_id,provider,platform,token,token_hash,status,last_seen_at,created_at,updated_at)
      VALUES(?,?,'fcm',?,?,?,'active',?,?,?)`, [deviceId, user.id, device.platform, device.token, device.tokenHash, nowIso(), nowIso(), nowIso()]]]);
    await ctx.audit(user.id, 'push_device', deviceId, existing ? 'refreshed' : 'registered', { platform: device.platform });
    return json(request, existing ? 200 : 201, { device: { id: deviceId, provider: 'fcm', platform: device.platform, status: 'active' }, push: ctx.providers.push });
  }
  if (method === 'POST' && pathname === '/api/me/push-devices/unregister') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const device = await validatePushDevice(body);
    if (!device.ok) throw httpError(422, device.error);
    await rateLimit(ctx, request, 'fcm-device', user.id);
    const existing = await ctx.db.one('SELECT * FROM push_devices WHERE token_hash=? AND user_id=?', device.tokenHash, user.id);
    if (existing) await ctx.db.batch(pushDeviceDeletionStatements(existing.id, user.id, 'device_unregistered'));
    if (existing) await ctx.audit(user.id, 'push_device', existing.id, 'unregistered', {});
    return json(request, 200, { ok: true, unregistered: Boolean(existing) });
  }
  const pushDeviceMatch = pathname.match(/^\/api\/me\/push-devices\/([^/]+)$/);
  if (method === 'DELETE' && pushDeviceMatch) {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'fcm-device', user.id);
    const results = await ctx.db.batch(pushDeviceDeletionStatements(pushDeviceMatch[1], user.id, 'device_unregistered'));
    if (!changesOf(results?.[2])) throw httpError(404, 'جهاز الإشعارات غير موجود');
    await ctx.audit(user.id, 'push_device', pushDeviceMatch[1], 'deleted', {});
    return json(request, 200, { ok: true });
  }

  if (pathname === '/api/me/addresses' && method === 'GET') {
    ctx.requireRole(['customer']);
    const rows = await ctx.db.all('SELECT * FROM saved_addresses WHERE owner_id=? ORDER BY is_default DESC, updated_at DESC', user.id);
    return json(request, 200, { addresses: rows.map((row) => ctx.savedAddressView(row)) });
  }
  if (pathname === '/api/me/addresses' && method === 'POST') {
    ctx.requireRole(['customer']);
    const data = validateSavedAddress(body);
    if (!data.ok) throw httpError(422, data.errors.join('، '));
    // Node parity: normalized address is identity; the same pin alone
    // is not (flats share a pin) unless one side is a generic GPS
    // label. A merge enriches label/kind/pin/notes/default instead of
    // discarding the customer's latest explicit save.
    const genericSavedAddress = (value) => /^(موقعي الحالي|موقع gps.*)$/i.test(normalizeArabicSearch(value));
    const findSavedAddressDuplicate = async () => (await ctx.db.all(
      'SELECT * FROM saved_addresses WHERE owner_id=?', user.id)).find((row) =>
      normalizeArabicSearch(row.address) === normalizeArabicSearch(data.address)
      || (data.lat !== null && row.lat !== null
        && Math.round(row.lat * 1e5) === Math.round(data.lat * 1e5)
        && Math.round(row.lng * 1e5) === Math.round(data.lng * 1e5)
        && (genericSavedAddress(row.address) || genericSavedAddress(data.address))));
    const mergeSavedAddress = async (existingAddress) => {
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
      const statements = [];
      if (merged.isDefault) statements.push(
        ['UPDATE saved_addresses SET is_default=0 WHERE owner_id=? AND id<>?', [user.id, existingAddress.id]]);
      statements.push(
        [`UPDATE saved_addresses SET label=?,kind=?,address=?,lat=?,lng=?,pin_confirmed=?,notes=?,is_default=?,updated_at=?
          WHERE id=? AND owner_id=?`,
          [merged.label, merged.kind, merged.address, merged.lat, merged.lng,
            merged.pinConfirmed ? 1 : 0, merged.notes, merged.isDefault ? 1 : 0,
            nowIso(), existingAddress.id, user.id]],
        ctx.auditStatement(user.id, 'saved_address', existingAddress.id, 'merged',
          { kind: merged.kind, hasPin: merged.lat !== null, isDefault: merged.isDefault }));
      await ctx.db.batch(statements);
      return ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', existingAddress.id, user.id);
    };
    const existingAddress = await findSavedAddressDuplicate();
    if (existingAddress) {
      return json(request, 200, { address: ctx.savedAddressView(await mergeSavedAddress(existingAddress)), duplicatePrevented: true, merged: true });
    }
    const count = (await ctx.db.one('SELECT COUNT(*) c FROM saved_addresses WHERE owner_id=?', user.id)).c;
    if (count >= 20) throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
    const addressId = newId('adr');
    const makeDefault = data.isDefault || count === 0;
    const stamp = nowIso();
    // Guarded insert: cap and exact-duplicate are re-checked inside
    // the write, so a concurrent double-tap on D1 cannot copy the row
    // or pass the cap; the loser merges into the winner below.
    const inserted = await ctx.db.run(`INSERT INTO saved_addresses(id,owner_id,label,kind,address,lat,lng,pin_confirmed,notes,is_default,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,0,?,?
      WHERE (SELECT COUNT(*) FROM saved_addresses WHERE owner_id=?) < 20
        AND NOT EXISTS (SELECT 1 FROM saved_addresses WHERE owner_id=? AND address=?)`,
      addressId, user.id, data.label, data.kind, data.address, data.lat, data.lng,
      data.pinConfirmed ? 1 : 0, data.notes, stamp, stamp, user.id, user.id, data.address);
    if (!changesOf(inserted)) {
      const racedAddress = await findSavedAddressDuplicate();
      if (racedAddress) {
        return json(request, 200, { address: ctx.savedAddressView(await mergeSavedAddress(racedAddress)), duplicatePrevented: true, merged: true });
      }
      throw httpError(422, 'وصلت لحد العناوين المحفوظة. احذف عنوانًا قديمًا أولًا');
    }
    const statements = [];
    if (makeDefault) statements.push(
      ['UPDATE saved_addresses SET is_default=0 WHERE owner_id=? AND id<>?', [user.id, addressId]],
      ['UPDATE saved_addresses SET is_default=1, updated_at=? WHERE id=? AND owner_id=?', [nowIso(), addressId, user.id]]);
    statements.push(ctx.auditStatement(user.id, 'saved_address', addressId, 'created',
      { kind: data.kind, hasPin: data.lat !== null, isDefault: makeDefault }));
    await ctx.db.batch(statements);
    return json(request, 201, { address: ctx.savedAddressView(await ctx.db.one('SELECT * FROM saved_addresses WHERE id=?', addressId)) });
  }
  const savedAddressDefaultMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)\/default$/);
  if (savedAddressDefaultMatch && method === 'POST') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressDefaultMatch[1], user.id);
    if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
    await ctx.db.batch([
      ['UPDATE saved_addresses SET is_default=0 WHERE owner_id=?', [user.id]],
      ['UPDATE saved_addresses SET is_default=1, updated_at=? WHERE id=? AND owner_id=?', [nowIso(), row.id, user.id]],
      ctx.auditStatement(user.id, 'saved_address', row.id, 'made_default', { kind: row.kind }),
    ]);
    return json(request, 200, { address: ctx.savedAddressView(await ctx.db.one('SELECT * FROM saved_addresses WHERE id=?', row.id)) });
  }
  const savedAddressMatch = pathname.match(/^\/api\/me\/addresses\/([^/]+)$/);
  if (savedAddressMatch && method === 'PATCH') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
    if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
    // Node parity: unsent kind/default stay; the pin stays only while
    // the address text is unchanged, else it drops with the old place.
    const addressChanged = typeof body.address === 'string'
      && normalizeArabicSearch(body.address) !== normalizeArabicSearch(row.address);
    const data = validateSavedAddress({
      ...body,
      kind: body.kind === undefined ? row.kind : body.kind,
      lat: body.lat === undefined ? (addressChanged ? null : row.lat) : body.lat,
      lng: body.lng === undefined ? (addressChanged ? null : row.lng) : body.lng,
      pinConfirmed: body.pinConfirmed === undefined
        ? (addressChanged ? false : Boolean(row.pin_confirmed)) : body.pinConfirmed,
      isDefault: body.isDefault === undefined ? Boolean(row.is_default) : body.isDefault,
    });
    if (!data.ok) throw httpError(422, data.errors.join('، '));
    const duplicate = (await ctx.db.all(
      'SELECT * FROM saved_addresses WHERE owner_id=? AND id<>?', user.id, row.id))
      .some((other) => normalizeArabicSearch(other.address)
        === normalizeArabicSearch(data.address));
    if (duplicate) throw httpError(422, 'عندك مكان محفوظ بنفس العنوان. عدّل المكان التاني أو احذفه الأول');
    const statements = [];
    if (data.isDefault) statements.push(
      ['UPDATE saved_addresses SET is_default=0 WHERE owner_id=? AND id<>?', [user.id, row.id]]);
    statements.push(
      [`UPDATE saved_addresses SET label=?,kind=?,address=?,lat=?,lng=?,pin_confirmed=?,notes=?,is_default=?,updated_at=?
        WHERE id=? AND owner_id=?`,
        [data.label, data.kind, data.address, data.lat, data.lng,
          data.pinConfirmed ? 1 : 0, data.notes, data.isDefault ? 1 : 0,
          nowIso(), row.id, user.id]],
      ctx.auditStatement(user.id, 'saved_address', row.id, 'updated',
        { kind: data.kind, hasPin: data.lat !== null, isDefault: data.isDefault }));
    await ctx.db.batch(statements);
    return json(request, 200, { address: ctx.savedAddressView(await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', row.id, user.id)) });
  }
  if (savedAddressMatch && method === 'DELETE') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', savedAddressMatch[1], user.id);
    if (!row) throw httpError(404, 'العنوان المحفوظ غير موجود');
    // Hard delete + audit in one batch; the audit guard re-checks the
    // owner-scoped row inside the batch, so a concurrent second
    // delete writes no second audit and returns a clean 404.
    const results = await ctx.db.batch([
      ctx.auditStatement(user.id, 'saved_address', row.id, 'deleted', { kind: row.kind },
        { sql: 'EXISTS (SELECT 1 FROM saved_addresses WHERE id=? AND owner_id=?)', params: [row.id, user.id] }),
      ['DELETE FROM saved_addresses WHERE id=? AND owner_id=?', [row.id, user.id]],
    ]);
    if (!changesOf(results[1])) throw httpError(404, 'العنوان المحفوظ غير موجود');
    return json(request, 200, { ok: true });
  }
  if (pathname === '/api/me/recent-places' && method === 'GET') {
    ctx.requireRole(['customer']);
    const rows = await ctx.db.all("SELECT * FROM orders WHERE customer_id=? AND status<>'cancelled' ORDER BY created_at DESC LIMIT 100", user.id);
    return json(request, 200, { places: ctx.recentPlacesFromOrders(rows, url.searchParams.get('limit')), source: 'customer_orders' });
  }
  if (pathname === '/api/me/passengers' && method === 'GET') {
    // Owner-only in every mode (Node parity): no bulk passenger PII.
    ctx.requireRole(['customer']);
    const rows = await ctx.db.all('SELECT * FROM saved_passengers WHERE owner_id=? ORDER BY created_at DESC', user.id);
    return json(request, 200, { passengers: rows.map((row) => ctx.savedPassengerView(row)) });
  }
  if (pathname === '/api/me/passengers' && method === 'POST') {
    ctx.requireRole(['customer']);
    const data = ctx.validateSavedPassenger(body);
    // Node parity merge identity: same normalized name + gender with
    // the same phone, or one phone missing and relationship matching.
    // Different phones stay different passengers; a merge enriches a
    // missing phone / corrected relationship.
    const findSavedPassengerDuplicate = async () => (await ctx.db.all(
      'SELECT * FROM saved_passengers WHERE owner_id=?', user.id))
      .filter((row) => normalizeArabicSearch(row.name) === normalizeArabicSearch(data.name)
        && row.gender === data.gender
        && ((row.phone && data.phone && row.phone === data.phone)
          || ((!row.phone || !data.phone) && row.relationship === data.relationship)))
      .sort((a, b) => Number(Boolean(b.phone && data.phone)) - Number(Boolean(a.phone && data.phone)))[0] || null;
    const mergeSavedPassenger = async (existingPassenger) => {
      await ctx.db.batch([
        ['UPDATE saved_passengers SET relationship=?,phone=?,updated_at=? WHERE id=? AND owner_id=?',
          [data.relationship, data.phone || existingPassenger.phone || null, nowIso(), existingPassenger.id, user.id]],
        ctx.auditStatement(user.id, 'saved_passenger', existingPassenger.id, 'merged',
          { relationship: data.relationship }),
      ]);
      return ctx.db.one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', existingPassenger.id, user.id);
    };
    const existingPassenger = await findSavedPassengerDuplicate();
    if (existingPassenger) {
      return json(request, 200, { passenger: ctx.savedPassengerView(await mergeSavedPassenger(existingPassenger)), duplicatePrevented: true, merged: true });
    }
    const passengerId = newId('pas');
    const inserted = await ctx.db.run(`INSERT INTO saved_passengers(id,owner_id,name,relationship,gender,phone,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM saved_passengers WHERE owner_id=?) < ?
        AND NOT EXISTS (SELECT 1 FROM saved_passengers
          WHERE owner_id=? AND name=? AND gender=? AND phone IS ?)`,
      passengerId, user.id, data.name, data.relationship, data.gender, data.phone, nowIso(), nowIso(),
      user.id, MAX_SAVED_PASSENGERS, user.id, data.name, data.gender, data.phone);
    if (!changesOf(inserted)) {
      const racedPassenger = await findSavedPassengerDuplicate();
      if (racedPassenger) {
        return json(request, 200, { passenger: ctx.savedPassengerView(await mergeSavedPassenger(racedPassenger)), duplicatePrevented: true, merged: true });
      }
      throw httpError(422, 'وصلت لحد الركاب المحفوظين. احذف راكبًا قديمًا أولًا', 'saved_passenger_limit');
    }
    await ctx.audit(user.id, 'saved_passenger', passengerId, 'created', { relationship: data.relationship });
    return json(request, 201, { passenger: ctx.savedPassengerView(await ctx.db.one('SELECT * FROM saved_passengers WHERE id=?', passengerId)) });
  }
  const savedPassengerMatch = pathname.match(/^\/api\/me\/passengers\/([^/]+)$/);
  if (savedPassengerMatch && method === 'DELETE') {
    ctx.requireRole(['customer']);
    const row = await ctx.db.one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', savedPassengerMatch[1], user.id);
    if (!row) throw httpError(404, 'الراكب المحفوظ غير موجود');
    const results = await ctx.db.batch([
      ctx.auditStatement(user.id, 'saved_passenger', row.id, 'deleted', {},
        { sql: 'EXISTS (SELECT 1 FROM saved_passengers WHERE id=? AND owner_id=?)', params: [row.id, user.id] }),
      ['DELETE FROM saved_passengers WHERE id=? AND owner_id=?', [row.id, user.id]],
    ]);
    if (!changesOf(results[1])) throw httpError(404, 'الراكب المحفوظ غير موجود');
    return json(request, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/me/verification') {
    ctx.requireRole(['captain']);
    const submittedVehicleType = ctx.parseCaptainVehicleInput(body.vehicleType);
    const vehicleType = submittedVehicleType || ctx.parseCaptainVehicleInput(user.vehicle_type);
    const gender = body.gender === undefined ? user.gender : ctx.validGender(body.gender);
    if (!gender) throw httpError(422, 'اختر النوع لإتمام التحقق');
    let phone = null; let phoneChanged = false;
    if (body.phone) {
      phone = normalizeAccountPhone(body.phone);
      if (!phone) throw httpError(422, 'اكتب رقم هاتف صحيح، زي 01012345678');
      phoneChanged = phone !== normalizeAccountPhone(user.phone);
      if (phoneChanged) {
        // C-08 (Node parity): step-up, anti-abuse restriction, verified
        // reset and atomic uniqueness for the login-phone change.
        await ctx.requireStepUp(body);
        await ctx.assertIdentityNotRestricted('phone', phone);
        const variants = accountPhoneVariants(phone);
        if (await ctx.db.one(
          `SELECT id FROM users WHERE phone IN (${variants.map(() => '?').join(',')}) AND id<>?`,
          ...variants, user.id)) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      }
    }
    if (String(phoneChanged ? phone : user.phone).startsWith('google:')) {
      throw httpError(422, 'أضف رقم هاتفك لإتمام التحقق');
    }
    const documentReferenceText = boundedTextInput(body.documentReference, 120);
    if (documentReferenceText === null) throw httpError(422, 'مرجع المستند غير صحيح');
    const documentReference = documentReferenceText || null;
    const guard = phoneChanged ? ctx.phoneUniquenessGuard(phone, user.id) : null;
    // When the phone changes, the vehicle/gender pending-review update and
    // offer invalidation are guarded on the phone update having landed.
    const landedGuard = phoneChanged
      ? ' AND EXISTS (SELECT 1 FROM users WHERE id=? AND phone=?)' : '';
    const landedParams = phoneChanged ? [user.id, phone] : [];
    const verificationStatements = [];
    if (phoneChanged) verificationStatements.push([
      `UPDATE users SET phone=?, phone_verified_at=NULL, phone_verification_status='unverified'
        WHERE id=?${guard.sql}`, [phone, user.id, ...guard.params]]);
    verificationStatements.push(
      [`UPDATE users SET vehicle_type=?, vehicle_plate=COALESCE(?,vehicle_plate), gender=?,
       verification_status='pending', verification_document_reference=COALESCE(?,verification_document_reference),
       verification_note=NULL, verification_reviewed_at=NULL, verification_reviewed_by=NULL WHERE id=?${landedGuard}`,
      [vehicleType, vehiclePlateInput(body), gender, documentReference, user.id, ...landedParams]],
      [`UPDATE offers SET status='rejected', updated_at=? WHERE captain_id=? AND status='pending'${landedGuard}`,
        [nowIso(), user.id, ...landedParams]],
    );
    const verificationResults = await ctx.db.batch(verificationStatements);
    if (phoneChanged && !changesOf(verificationResults[0])) {
      throw httpError(409, 'رقم الهاتف مسجل بالفعل');
    }
    await ctx.audit(user.id, 'user', user.id, 'verification_submitted', {
      hasDocumentReference: Boolean(body.documentReference), vehicleType, phoneChanged,
      invalidatedOffers: changesOf(verificationResults[verificationResults.length - 1]),
    });
    return json(request, 200, {
      user: await ctx.publicUser(await ctx.db.one('SELECT * FROM users WHERE id=?', user.id)),
      message: 'تم إرسال طلب التحقق للإدارة',
    });
  }

  if (method === 'POST' && pathname === '/api/orders') {
    ctx.requireRole(['customer']);
    const creation = await orderCreationInput(body, request.headers.get('Idempotency-Key'));
    if (creation.key) {
      const existing = await ctx.db.one(
        'SELECT * FROM orders WHERE customer_id=? AND idempotency_key=?', user.id, creation.key);
      if (existing) {
        if (existing.creation_fingerprint !== creation.fingerprint) {
          throw httpError(409, 'مفتاح منع التكرار مستخدم لإنشاء طلب مختلف', 'order_idempotency_conflict');
        }
        return json(request, 200, { order: await ctx.orderView(existing, user), duplicatePrevented: true });
      }
    }
    await ctx.assertIncidentOpen('newOrders');
    await rateLimit(ctx, request, 'orders', user.id);
    if (String(user.phone || '').startsWith('google:')) {
      throw httpError(422, 'أضف رقم هاتفك قبل إرسال الطلب');
    }
    if (!ctx.validGender(user.gender)) throw httpError(422, 'اختر النوع قبل إرسال الطلب');
    if (ctx.providers.phoneVerification.required && !user.phone_verified_at) throw httpError(422, 'وثّق رقم هاتفك قبل إرسال الطلب');
    // Node parity: a saved id must describe the same person/place as
    // any fields submitted with it; mixing a saved pin/identity with
    // different text builds a hybrid order nobody chose. Malformed
    // ids are a clean 422, never a bind error.
    if (body.savedPassengerId !== undefined && body.savedPassengerId !== null && body.savedPassengerId !== ''
      && typeof body.savedPassengerId !== 'string') {
      throw httpError(422, 'اختار راكبًا محفوظًا من قائمتك أو اكتب بياناته من جديد', 'saved_passenger_invalid');
    }
    if (body.type === 'ride' && body.savedPassengerId) {
      const saved = await ctx.db.one('SELECT * FROM saved_passengers WHERE id=? AND owner_id=?', body.savedPassengerId, user.id);
      if (!saved) throw httpError(404, 'الراكب المحفوظ غير موجود');
      if (body.passengerGender && body.passengerGender !== saved.gender) {
        throw httpError(422, 'نوع الراكب لا يطابق الراكب المحفوظ؛ راجع مين اللي هيركب فعليًا', 'saved_passenger_gender_mismatch');
      }
      const nameMismatch = typeof body.passengerName === 'string' && body.passengerName.trim()
        && normalizeArabicSearch(body.passengerName) !== normalizeArabicSearch(saved.name);
      const phoneMismatch = typeof body.passengerPhone === 'string' && body.passengerPhone.trim()
        && normalizeContactPhone(body.passengerPhone) !== (saved.phone || null);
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
      const saved = await ctx.db.one('SELECT * FROM saved_addresses WHERE id=? AND owner_id=?', body[idKey], user.id);
      if (!saved) throw httpError(404, 'العنوان المحفوظ غير موجود');
      const submittedAddress = body[`${prefix}Address`];
      const addressMismatch = typeof submittedAddress === 'string' && submittedAddress.trim()
        && normalizeArabicSearch(submittedAddress) !== normalizeArabicSearch(saved.address);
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
    if (savedAddressNotes.length && !(typeof body.notes === 'string' && body.notes.trim())) {
      body = { ...body, notes: savedAddressNotes.join('؛ ').slice(0, 500) };
    }
    const validation = validateOrderInput(body, await ctx.feeTiers());
    if (!validation.ok) throw httpError(422, validation.errors.join('، '), 'order_validation_failed');
    if (validation.passengerRelationship === 'self' && validation.passengerGender
        && validation.passengerGender !== ctx.validGender(user.gender)) {
      throw httpError(422, 'اخترت أنك الراكب لكن نوع الراكب مختلف عن حسابك؛ راجع مين اللي هيركب فعليًا', 'passenger_self_gender_mismatch');
    }
    ctx.assertTrustAllowsOrderValue(user, validation.purchaseEstimate, 'حسابك');
    const creationSuspension = ctx.orderSuspension(user);
    if (creationSuspension) {
      const error = httpError(403, `حسابك موقوف مؤقتًا عن الطلبات الجديدة حتى ${creationSuspension.until}. ${creationSuspension.reason || ''}`);
      error.code = 'order_suspended'; error.orderSuspension = creationSuspension; throw error;
    }
    const prohibited = /(سلاح|مخدر|حشيش|هيروين|كوكايين|خمر|كحول|weapon|drug|cocaine|heroin|alcohol)/i;
    if (prohibited.test(`${validation.details} ${validation.notes || ''}`)) {
      throw httpError(422, 'هذا النوع من الطلبات غير مسموح');
    }
    const orderId = newId('ord');
    const stamp = nowIso();
    const isRide = body.type === 'ride';
    const orderGuard = { sql: 'EXISTS (SELECT 1 FROM orders WHERE id=?)', params: [orderId] };
    // One D1 batch: guarded order insert + audit + volume flag. A retry
    // with the same customer/key inserts nothing and is classified from
    // the stored row/fingerprint below; a batch failure creates no order
    // without its audit (or audit/flag without the order).
    let results;
    try {
      results = await ctx.db.batch([
        [`INSERT INTO orders(id,customer_id,type,place_name,pickup_address,dropoff_address,
            pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_pin_confirmed,dropoff_pin_confirmed,pickup_accuracy,dropoff_accuracy,details,quantity,notes,
            purchase_estimate,proposed_fare,passenger_count,vehicle_preference,ride_vehicle_type,preferred_captain_gender,passenger_gender,passenger_relationship,passenger_name,passenger_phone,recipient_name,recipient_phone,stops,
            idempotency_key,creation_fingerprint,status,promised_minutes,created_at,updated_at)
          SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
          WHERE ? IS NULL OR NOT EXISTS (
            SELECT 1 FROM orders WHERE customer_id=? AND idempotency_key=?)`,
          [orderId, user.id, body.type,
            isRide ? (validation.placeName || validation.pickupAddress) : validation.placeName,
            validation.pickupAddress, validation.dropoffAddress,
            validation.pickupLat, validation.pickupLng, validation.dropoffLat, validation.dropoffLng,
            validation.pickupPinConfirmed ? 1 : 0, validation.dropoffPinConfirmed ? 1 : 0,
            validation.pickupAccuracy, validation.dropoffAccuracy,
            isRide ? (validation.details || `وصلني · ${validation.passengerCount} راكب`) : validation.details,
            validation.quantity, validation.notes,
            validation.purchaseEstimate, validation.proposedFare,
            validation.passengerCount, validation.vehiclePreference, validation.vehicleType,
            validation.preferredCaptainGender, validation.passengerGender, validation.passengerRelationship,
            validation.passengerName, validation.passengerPhone, validation.recipientName,
            validation.recipientPhone, validation.stops, creation.key, creation.fingerprint, 'published',
            validation.promisedMinutes, stamp, stamp,
            creation.key, user.id, creation.key]],
        ctx.auditStatement(user.id, 'order', orderId, 'created', {
          proposedFare: validation.proposedFare, purchaseEstimate: validation.purchaseEstimate,
          idempotent: Boolean(creation.key),
        }, orderGuard),
        [`INSERT INTO fraud_flags(id,user_id,order_id,reason,severity,status,created_at)
          SELECT ?,?,?,?,'medium','open',?
          WHERE ${orderGuard.sql}
            AND (SELECT COUNT(*) FROM orders
              WHERE customer_id=? AND created_at>=datetime('now','-1 hour')) > 5`,
          [newId('flg'), user.id, orderId, 'عدد طلبات مرتفع خلال ساعة', stamp,
            ...orderGuard.params, user.id]],
      ]);
    } catch (error) {
      if (creation.key && /unique/i.test(String(error?.message || error))) {
        const existing = await ctx.db.one(
          'SELECT * FROM orders WHERE customer_id=? AND idempotency_key=?', user.id, creation.key);
        if (existing && existing.creation_fingerprint === creation.fingerprint) {
          return json(request, 200, { order: await ctx.orderView(existing, user), duplicatePrevented: true });
        }
        if (existing) throw httpError(409, 'مفتاح منع التكرار مستخدم لإنشاء طلب مختلف', 'order_idempotency_conflict');
      }
      throw error;
    }
    if (!changesOf(results[0])) {
      const existing = creation.key ? await ctx.db.one(
        'SELECT * FROM orders WHERE customer_id=? AND idempotency_key=?', user.id, creation.key) : null;
      if (existing && existing.creation_fingerprint === creation.fingerprint) {
        return json(request, 200, { order: await ctx.orderView(existing, user), duplicatePrevented: true });
      }
      if (existing) throw httpError(409, 'مفتاح منع التكرار مستخدم لإنشاء طلب مختلف', 'order_idempotency_conflict');
      throw httpError(409, 'تعذر إنشاء الطلب؛ حدّث الصفحة وحاول تاني', 'order_create_conflict');
    }
    return json(request, 201, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
  }

  if (method === 'GET' && pathname === '/api/orders/mine') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const { limit, cursor } = pageParams(url);
    const where = []; const params = [];
    if (user.role === 'customer') { where.push('customer_id=?'); params.push(user.id); }
    else if (user.role === 'captain') {
      // Indexed UNION of own + offered ids; EXPLAIN showed the old
      // correlated EXISTS form SCANs all orders (Node parity).
      // Captain mode never returns the same account's customer trips,
      // and the earnings summary below is captain-only.
      where.push('id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?)');
      params.push(user.id, user.id);
    } else if (!(['admin', 'developer'].includes(user.role) && await ctx.hasCap('orders.view'))) {
      // Staff mode (Node parity): only this account's OWN orders under
      // either hat, so an active order stays first after switching to
      // support/developer; no earnings summary in staff mode.
      where.push('(customer_id=? OR id IN (SELECT id FROM orders WHERE captain_id=? UNION SELECT order_id FROM offers WHERE captain_id=?))');
      params.push(user.id, user.id, user.id);
    }
    if (cursor) { where.push('(created_at<? OR (created_at=? AND id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const rows = await ctx.db.all(`SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
    const summary = user.role === 'captain' ? await (async () => {
      // Cairo calendar periods (Node parity): today / last 7 days /
      // this month / total over COALESCE(completed_at, updated_at).
      const periods = cairoEarningsPeriods();
      const moment = 'COALESCE(completed_at, updated_at)';
      const agg = await ctx.db.one(`SELECT COUNT(*) total_c, COALESCE(SUM(final_fare),0) total_gross,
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
      const adjAgg = await ctx.db.one(`SELECT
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
      const pointsAgg = await ctx.db.one(`SELECT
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
        const priorOrderFeeAdjustments = prefix === 'total' ? 0 : money(adjAgg[`${prefix}_adj`] || 0);
        return { completedOrders: agg[`${prefix}_c`],
          grossFare: agg[`${prefix}_gross`], platformFees: agg[`${prefix}_fees`],
          standardPlatformFees: agg[`${prefix}_standard_fees`],
          feeRelief: money(agg[`${prefix}_standard_fees`] - agg[`${prefix}_fees`]),
          fareCreditApplied: agg[`${prefix}_fare_credit`],
          customerFees: agg[`${prefix}_customer_fees`],
          debtAccrued: agg[`${prefix}_debt_accrued`],
          priorOrderFeeAdjustments,
          negotiationPointsUsed: { free: pointsAgg[`${prefix}_free`] || 0,
            paid: pointsAgg[`${prefix}_paid`] || 0 },
          netEarnings: money(agg[`${prefix}_gross`] - agg[`${prefix}_fees`] + priorOrderFeeAdjustments), from };
      };
      const total = period('total', null);
      return { ...total, captainDebt: await ctx.captainDebtView(user.id),
        timezone: periods.timezone,
        periods: { today: period('today', periods.todayFrom),
          last7Days: period('week', periods.last7DaysFrom),
          month: period('month', periods.monthFrom), total } };
    })() : null;
    return json(request, 200, {
      orders: await ctx.orderListViews(page, user),
      pagination, summary, nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
    });
  }

  if (method === 'GET' && pathname === '/api/orders/open') {
    ctx.requireRole(['captain']);
    await ctx.expireCaptainDocuments(user.id);
    // Refresh only the field expiry may have changed: `user` is const
    // and carries the effective role/session authenticate() attached.
    user.verification_status = (await ctx.db.one(
      'SELECT verification_status FROM users WHERE id=?', user.id))?.verification_status;
    if (user.verification_status !== 'verified') {
      throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
    }
    const suspension = ctx.orderSuspension(user);
    const trustRestriction = ctx.activeTrustRestriction(user);
    const captainDebt = await ctx.captainDebtView(user.id);
    if (suspension || trustRestriction?.restriction === 'orders_paused' || captainDebt.blocked) {
      return json(request, 200, { orders: [], points: await ctx.pointState(user.id), orderSuspension: suspension, trustRestriction, captainDebt, pagination: { limit: 0, hasMore: false, nextCursor: null } });
    }
    const { limit, cursor } = pageParams(url);
    // Gender/vehicle/trust eligibility filtered in SQL with the customer
    // JOINed once — no per-order gender lookup (N+1), and pages contain
    // only eligible orders. Effective preference mirrors
    // captainMatchesPreference/isProhibitedMotorcycleRide (Node parity).
    const passengerGenderSql = `CASE WHEN o.passenger_gender IN ('male','female') THEN o.passenger_gender END`;
    const effectivePrefSql = `CASE WHEN o.type='ride' AND COALESCE(o.ride_vehicle_type,'taxi')='motorcycle'
        THEN COALESCE((${passengerGenderSql}),'invalid')
      ELSE COALESCE(NULLIF(o.preferred_captain_gender,''),'any') END`;
    const where = [`o.status IN ('published','offers_available','negotiating')`, 'o.customer_id<>?',
      `((${effectivePrefSql})='any' OR (${effectivePrefSql})=?)`];
    const params = [user.id, ctx.validGender(user.gender)];
    const captainVehicle = ctx.normalizeCaptainVehicle(user.vehicle_type);
    if (!captainVehicle || !user.vehicle_plate || !ctx.validGender(user.gender)) where.push(`o.type<>'ride'`);
    else { where.push(`(o.type<>'ride' OR COALESCE(o.ride_vehicle_type,'taxi')=?)`); params.push(captainVehicle); }
    if (trustRestriction?.restriction === 'limited_value') {
      where.push('COALESCE(o.purchase_estimate,0)<=?'); params.push(TRUST_LIMITED_PURCHASE_EGP);
    }
    if (cursor) { where.push('(o.created_at<? OR (o.created_at=? AND o.id<?))'); params.push(cursor[0], cursor[0], cursor[1]); }
    const rows = await ctx.db.all(`SELECT o.* FROM orders o JOIN users customer ON customer.id=o.customer_id
      WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`, ...params, limit + 1);
    const { page, pagination } = pageSlice(rows, limit, (o) => [o.created_at, o.id]);
    // No captain-location ordering (Node parity): lat/lng ignored,
    // newest-first on the (created_at,id) cursor.
    const orders = await ctx.orderListViews(page, user);
    return json(request, 200, { orders, points: await ctx.pointState(user.id), trustRestriction, captainDebt, pagination,
      nextCursor: pagination.nextCursor, hasMore: pagination.hasMore });
  }

  const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/([^/]+))?$/);
  if (orderMatch) {
    const [, orderId, action] = orderMatch;
    if (method === 'GET' && !action) {
      ctx.requireRole(SWITCHABLE_ROLES);
      // Truthful read: a stored-expired offer must not leave the order
      // claiming offers_available/awaiting_customer_approval with no
      // live offer behind it (Node parity).
      await ctx.expirePendingOffers(orderId);
      const order = await ctx.getOrder(orderId);
      let canView = await ctx.hasCap('orders.view') || order.customer_id === user.id
        || order.captain_id === user.id;
      if (!canView && user.role === 'captain'
        && ['published', 'offers_available', 'negotiating'].includes(order.status)) {
        // Direct read passes the SAME eligibility gates as the open list
        // (Node parity): verified, not suspended/trust-paused, not own
        // order, gender + motorcycle safety, ride vehicle, trust ceiling.
        const trustRestriction = ctx.activeTrustRestriction(user);
        canView = order.customer_id !== user.id
          && !ctx.orderSuspension(user)
          && trustRestriction?.restriction !== 'orders_paused'
          && !(trustRestriction?.restriction === 'limited_value'
            && Number(order.purchase_estimate || 0) > TRUST_LIMITED_PURCHASE_EGP);
        if (canView) {
          try {
            await ctx.assertCaptainEligibleForOrder(order,
              await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id),
              await ctx.db.one('SELECT * FROM users WHERE id=?', user.id));
          } catch { canView = false; }
        }
      }
      if (!canView) throw httpError(403, 'لا يمكنك عرض هذا الطلب', 'order_view_forbidden');
      return json(request, 200, { order: await ctx.orderView(order, user) });
    }

    if (method === 'POST' && action === 'offers') {
      ctx.requireRole(['captain']);
      await rateLimit(ctx, request, 'offers', user.id);
      await ctx.expireCaptainDocuments(user.id);
      user.verification_status = (await ctx.db.one(
        'SELECT verification_status FROM users WHERE id=?', user.id))?.verification_status;
      const kind = body.kind;
      if (!['accept', 'negotiate'].includes(kind)) throw httpError(422, 'نوع العرض غير صحيح');
      const idempotencyKey = String(body.idempotencyKey || '').trim();
      if (idempotencyKey.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب');
      const assertOfferIdempotencyMatches = (offer) => {
        const requestedFare = kind === 'negotiate' ? money(body.fare) : null;
        if (offer.captain_id !== user.id || offer.order_id !== orderId || offer.kind !== kind ||
            (kind === 'negotiate' && Number(offer.fare) !== requestedFare)) {
          throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى', 'offer_idempotency_conflict');
        }
      };
      await ctx.expirePendingOffers(orderId);
      const existing = await ctx.db.one(
        'SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey,
      );
      if (existing) {
        assertOfferIdempotencyMatches(existing);
        return json(request, 200, {
          offer: await ctx.offerView(existing, user),
          points: await ctx.pointState(user.id),
          duplicatePrevented: true,
        });
      }

      const order = await ctx.getOrder(orderId);
      const orderCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
      // Detected prohibited attempt first (Node parity): verification,
      // incident pause, closed order and own-order gates must not
      // swallow the safety violation. Exact replay above is not new.
      if (ctx.isProhibitedMotorcycleRide(order, orderCustomer, captain)) {
        const suspension = await ctx.recordSafetyViolation(captain, order, 'prohibited_motorcycle_offer_attempt');
        const error = httpError(403, `${WASLNY_SAFETY_REASON}. تم إيقاف استقبال الطلبات أسبوعًا حتى ${suspension.until}.`);
        error.code = 'waslny_motorcycle_prohibited'; error.orderSuspension = suspension; throw error;
      }
      if (user.verification_status !== 'verified') {
        throw httpError(403, 'حساب الكابتن بانتظار التحقق من الهوية');
      }
      if (kind === 'negotiate') await ctx.assertIncidentOpen('money');
      if (await ctx.db.one(
        "SELECT 1 FROM offers WHERE order_id=? AND captain_id=? AND status='captain_cancelled'", orderId, user.id)) {
        throw httpError(409, 'انت لغيت الطلب ده بعد ما اتختارت، فمش هتقدر تقدم عليه تاني.', 'captain_cancelled_order');
      }
      const unavailable = offerUnavailableReason(order, user.id);
      if (unavailable) throw httpError(409, unavailable.message, unavailable.code);
      if (order.customer_id === user.id) throw httpError(422, 'لا يمكنك تقديم عرض على طلبك');
      const suspension = ctx.orderSuspension(captain);
      if (suspension) throw httpError(403, `حسابك موقوف عن استقبال الطلبات حتى ${suspension.until}. ${suspension.reason || ''}`);
      await ctx.assertCaptainDebtAllowsNewOrder(captain.id);
      ctx.assertTrustAllowsOrderValue(captain, order.type === 'purchase' ? order.purchase_estimate : 0, 'حسابك');
      await ctx.assertCaptainEligibleForOrder(order, orderCustomer, captain);
      const pending = await ctx.db.one(
        "SELECT * FROM offers WHERE order_id=? AND captain_id=? AND status='pending'", orderId, user.id,
      );
      if (pending) throw httpError(409, 'عندك عرض شغال على الأوردر ده بالفعل. ما اتخصمتش نقطة تانية.', 'offer_already_pending');
      const fare = kind === 'accept' ? order.proposed_fare : money(body.fare);
      if (fare === null || fare < MIN_CAPTAIN_FARE) {
        throw httpError(422, `اكتب أجرة ${MIN_CAPTAIN_FARE} جنيهًا أو أكتر. ما اتخصمتش نقطة.`, 'fare_below_minimum');
      }
      if (fare > MAX_FARE_EGP) {
        throw httpError(422, `الأجرة أكبر من الحد المسموح ${MAX_FARE_EGP} جنيهًا. ما اتخصمتش نقطة.`, 'fare_too_large');
      }
      if (feeForFare(fare, await ctx.feeTiers()) === null) {
        throw httpError(422, `${feeTierUnavailableMessage(fare)}. ما اتخصمتش نقطة.`, 'fare_fee_tier_unconfigured');
      }

      // One D1 batch = one transaction: usage row, guarded offer insert,
      // durable negotiation-point consumption record, free/paid debit,
      // order status, audit and notification land together or not at all.
      // The offer insert itself re-checks (inside the batch, never from a
      // pre-batch read) that the order is still open, the captain is still
      // active+verified, no pending offer/idempotency twin exists, and —
      // for a negotiation — a free slot or paid balance is still available.
      // Two concurrent negotiations spending the last point therefore land
      // exactly one offer; the loser is classified below with no debit.
      const dateKey = cairoDateKey();
      const offerId = newId('off');
      const stamp = nowIso();
      const expiresAt = offerExpiresAt(stamp);
      const nextStatus = kind === 'negotiate' ? 'negotiating' : 'offers_available';
      const offerGuard = {
        sql: 'EXISTS (SELECT 1 FROM offers WHERE id=?)',
        params: [offerId],
      };
      const statements = [];
      if (kind === 'negotiate') {
        statements.push([
          `INSERT INTO negotiation_usage(captain_id,date_key,free_used,paid_used) VALUES(?,?,0,0)
           ON CONFLICT(captain_id,date_key) DO NOTHING`,
          [user.id, dateKey],
        ]);
      }
      const offerInsertIndex = statements.length;
      statements.push([
        `INSERT INTO offers(id,order_id,captain_id,kind,fare,status,idempotency_key,expires_at,created_at,updated_at)
         SELECT ?,?,?,?,?, 'pending', ?,?,?,?
         WHERE EXISTS (SELECT 1 FROM orders
             WHERE id=? AND customer_id<>?
               AND status IN ('published','offers_available','negotiating'))
           AND EXISTS (SELECT 1 FROM users
             WHERE id=? AND status='active' AND verification_status='verified'
               AND deleted_at IS NULL AND closed_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM offers WHERE idempotency_key=?)
           AND NOT EXISTS (SELECT 1 FROM offers
             WHERE order_id=? AND captain_id=? AND status='pending'
               AND (expires_at IS NULL OR expires_at>?))
           AND (?='accept'
             OR EXISTS (SELECT 1 FROM negotiation_usage
                  WHERE captain_id=? AND date_key=? AND free_used<?)
             OR EXISTS (SELECT 1 FROM point_wallets
                  WHERE captain_id=? AND balance>0))`,
        [offerId, orderId, user.id, kind, fare, idempotencyKey, expiresAt, stamp, stamp,
          orderId, user.id, user.id, idempotencyKey, orderId, user.id, stamp,
          kind, user.id, dateKey, FREE_NEGOTIATIONS_PER_DAY, user.id],
      ]);
      if (kind === 'negotiate') {
        statements.push(
          [`INSERT INTO negotiation_point_uses
              (id,offer_id,captain_id,order_id,date_key,source,idempotency_key,created_at)
            SELECT ?,?,?,?,?, CASE WHEN EXISTS (
                SELECT 1 FROM negotiation_usage
                WHERE captain_id=? AND date_key=? AND free_used<?)
              THEN 'free' ELSE 'paid' END, ?,?
            WHERE ${offerGuard.sql}`,
            [newId('npu'), offerId, user.id, orderId, dateKey,
              user.id, dateKey, FREE_NEGOTIATIONS_PER_DAY,
              idempotencyKey, stamp, ...offerGuard.params]],
          [`UPDATE negotiation_usage SET free_used=free_used+1
            WHERE captain_id=? AND date_key=? AND free_used<?
              AND EXISTS (SELECT 1 FROM negotiation_point_uses
                WHERE offer_id=? AND source='free')`,
            [user.id, dateKey, FREE_NEGOTIATIONS_PER_DAY, offerId]],
          [`UPDATE point_wallets SET balance=balance-1
            WHERE captain_id=? AND balance>0
              AND EXISTS (SELECT 1 FROM negotiation_point_uses
                WHERE offer_id=? AND source='paid')`,
            [user.id, offerId]],
          [`UPDATE negotiation_usage SET paid_used=paid_used+1
            WHERE captain_id=? AND date_key=?
              AND EXISTS (SELECT 1 FROM negotiation_point_uses
                WHERE offer_id=? AND source='paid')`,
            [user.id, dateKey, offerId]],
        );
      }
      statements.push(
        [`UPDATE orders SET status=?, updated_at=? WHERE id=?
           AND status IN ('published','offers_available','negotiating')
           AND ${offerGuard.sql}`,
          [nextStatus, stamp, orderId, ...offerGuard.params]],
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,'offer',id,?,
            json_object('orderId',order_id,'fare',fare,'expiresAt',expires_at,'pointSource',
              COALESCE((SELECT source FROM negotiation_point_uses WHERE offer_id=offers.id),'none')),?
          FROM offers WHERE id=?`,
          [newId('aud'), user.id,
            kind === 'accept' ? 'direct_accept_offer' : 'negotiation_offer',
            stamp, offerId]],
        ...(await ctx.notifyStatements(
          order.customer_id, 'عرض جديد على طلبك',
          kind === 'accept' ? `كابتن قبل أجرتك ${fare} جنيهًا.` : `كابتن عرض أجرة ${fare} جنيهًا.`,
          orderId, offerGuard,
        )),
      );
      let results;
      try {
        results = await ctx.db.batch(statements);
      } catch (error) {
        const duplicate = await ctx.db.one(
          'SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey,
        );
        if (duplicate) {
          assertOfferIdempotencyMatches(duplicate);
          return json(request, 200, {
            offer: await ctx.offerView(duplicate, user),
            points: await ctx.pointState(user.id),
            duplicatePrevented: true,
          });
        }
        if (String(error.message || error).toLowerCase().includes('unique')) {
          throw httpError(409, 'عندك عرض شغال على الأوردر ده بالفعل. ما اتخصمتش نقطة تانية.', 'offer_already_pending');
        }
        throw error;
      }
      if (!changesOf(results[offerInsertIndex])) {
        const duplicate = await ctx.db.one(
          'SELECT * FROM offers WHERE idempotency_key=?', idempotencyKey,
        );
        if (duplicate) {
          assertOfferIdempotencyMatches(duplicate);
          return json(request, 200, {
            offer: await ctx.offerView(duplicate, user),
            points: await ctx.pointState(user.id),
            duplicatePrevented: true,
          });
        }
        const freshOrder = await ctx.getOrder(orderId);
        const freshUnavailable = offerUnavailableReason(freshOrder, user.id);
        if (freshUnavailable) {
          throw httpError(409, freshUnavailable.message, freshUnavailable.code);
        }
        const freshPending = await ctx.db.one(
          "SELECT id FROM offers WHERE order_id=? AND captain_id=? AND status='pending'",
          orderId, user.id,
        );
        if (freshPending) throw httpError(409, 'عندك عرض شغال على الأوردر ده بالفعل. ما اتخصمتش نقطة تانية.', 'offer_already_pending');
        const freshCaptain = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
        if (!freshCaptain || freshCaptain.status !== 'active'
          || freshCaptain.verification_status !== 'verified') {
          throw httpError(403, 'هذا الكابتن غير مؤهل لتنفيذ الطلب الآن');
        }
        if (kind === 'negotiate') {
          throw httpError(402, 'خلصت مفاوضاتك المجانية النهارده ومفيش نقاط مدفوعة. تقدر تقبل أجرة العميل مباشرة من غير نقاط، أو تزود نقطة بـ5 جنيهات.', 'negotiation_points_exhausted');
        }
        throw httpError(409, 'الطلب ده ما بقاش متاح للعروض. ما اتخصمتش نقطة.', 'order_not_available');
      }
      const offer = await ctx.db.one('SELECT * FROM offers WHERE id=?', offerId);
      return json(request, 201, {
        offer: await ctx.offerView(offer, user),
        points: await ctx.pointState(user.id),
      });
    }

    if (method === 'POST' && action === 'accept-offer') {
      ctx.requireRole(['customer']);
      await ctx.expirePendingOffers(orderId);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (!orderTransitionAllowed('customer_decision', order.status)) {
        throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
      }
      const offer = await ctx.db.one(
        `SELECT * FROM offers WHERE id=? AND order_id=? AND status='pending'
          AND (expires_at IS NULL OR expires_at>?)`, body.offerId, orderId, nowIso(),
      );
      if (!offer) {
        const expired = await ctx.db.one(
          "SELECT id FROM offers WHERE id=? AND order_id=? AND status='expired'", body.offerId, orderId,
        );
        if (expired) throw httpError(409, 'انتهى العرض. اختار عرضًا تاني أو استنى عرض جديد', 'offer_expired');
        throw httpError(404, 'العرض غير متاح');
      }
      const offerCaptain = await ctx.db.one('SELECT * FROM users WHERE id=?', offer.captain_id);
      if (ctx.isProhibitedMotorcycleRide(order, user, offerCaptain)) {
        await ctx.db.run("UPDATE offers SET status='rejected', updated_at=? WHERE id=?", nowIso(), offer.id);
        await ctx.recordSafetyViolation(offerCaptain, order, 'prohibited_motorcycle_offer_selected');
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (ctx.orderSuspension(offerCaptain)) throw httpError(403, 'هذا الكابتن موقوف مؤقتًا عن استقبال الطلبات');
      await ctx.assertCaptainDebtAllowsNewOrder(offerCaptain.id);
      ctx.assertTrustAllowsOrderValue(offerCaptain, order.type === 'purchase' ? order.purchase_estimate : 0, 'هذا الكابتن');
      try {
        await ctx.assertCaptainEligibleForOrder(order, user, offerCaptain);
      } catch (error) {
        await ctx.db.run(
          "UPDATE offers SET status='rejected', updated_at=? WHERE id=? AND status='pending'",
          nowIso(), offer.id,
        );
        throw error;
      }
      const fee = feeForFare(offer.fare, await ctx.feeTiers());
      if (fee === null) {
        throw httpError(422, feeTierUnavailableMessage(offer.fare), 'fare_fee_tier_unconfigured');
      }
      const stamp = nowIso();
      const assignmentToken = newId('asg');
      const assignmentGuard = {
        sql: `EXISTS (SELECT 1 FROM orders WHERE id=? AND status='captain_selected'
          AND captain_id=? AND assignment_token=?)`,
        params: [orderId, offer.captain_id, assignmentToken],
      };
      // One D1 batch: guarded assignment claim (open order + pending
      // offer + active/verified captain) + accepted/rejected offers +
      // audit + captain notification/outbox, all gated by this attempt's
      // assignment_token. A concurrent loser claims nothing and its
      // later statements match no token, so no half-assigned order,
      // duplicate audit, or duplicate notification can land.
      const results = await ctx.db.batch([
        [`UPDATE orders SET captain_id=?, final_fare=?, standard_platform_fee=?,
            assignment_token=?, status='captain_selected', updated_at=?
          WHERE id=? AND customer_id=? AND status IN ('published','offers_available','negotiating','awaiting_customer_approval')
            AND EXISTS (SELECT 1 FROM offers WHERE id=? AND order_id=orders.id AND status='pending'
              AND (expires_at IS NULL OR expires_at>?))
            AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='active' AND verification_status='verified'
              AND deleted_at IS NULL AND closed_at IS NULL)`,
          [offer.captain_id, offer.fare, fee, assignmentToken, stamp,
            orderId, user.id, offer.id, stamp, offer.captain_id]],
        [`UPDATE offers SET status='accepted', updated_at=?
          WHERE id=? AND order_id=? AND status='pending' AND ${assignmentGuard.sql}`,
          [stamp, offer.id, orderId, ...assignmentGuard.params]],
        [`UPDATE offers SET status='rejected', updated_at=?
          WHERE order_id=? AND id<>? AND status='pending' AND ${assignmentGuard.sql}`,
          [stamp, orderId, offer.id, ...assignmentGuard.params]],
        ctx.auditStatement(user.id, 'order', orderId, 'offer_accepted', {
          offerId: offer.id, captainId: offer.captain_id, finalFare: offer.fare, standardPlatformFee: fee,
        }, assignmentGuard),
        ...(await ctx.notifyStatements(offer.captain_id, 'تم اختيارك لتنفيذ طلب',
          `الأجرة النهائية ${offer.fare} جنيهًا.`, orderId, assignmentGuard)),
      ]);
      if (!changesOf(results[0])) throw httpError(409, 'تم اختيار كابتن بالفعل أو أُغلق الطلب');
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'reject-offer') {
      ctx.requireRole(['customer']);
      await ctx.expirePendingOffers(orderId);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (!orderTransitionAllowed('customer_decision', order.status)) {
        throw httpError(409, 'الطلب لم يعد مفتوحًا للعروض');
      }
      const stamp = nowIso();
      const rejectedOffer = await ctx.db.one(
        'SELECT captain_id, fare FROM offers WHERE id=? AND order_id=?',
        body.offerId, orderId);
      const rejectedGuard = {
        sql: `EXISTS (SELECT 1 FROM offers WHERE id=? AND order_id=?
            AND status='rejected' AND updated_at=?)
          AND NOT EXISTS (SELECT 1 FROM audit_log
            WHERE entity='offer' AND entity_id=? AND action='rejected_by_customer')`,
        params: [body.offerId, orderId, stamp, body.offerId],
      };
      // One batch: reject the pending offer, recompute the order status
      // from remaining pending offers (last rejection -> published), and
      // audit once. A concurrent duplicate reject changes no offer and
      // its audit is blocked by the first rejection's audit row.
      const results = await ctx.db.batch([
        [`UPDATE offers SET status='rejected', updated_at=?
          WHERE id=? AND order_id=? AND status='pending'
            AND (expires_at IS NULL OR expires_at>?)
            AND EXISTS (SELECT 1 FROM orders WHERE id=? AND customer_id=?
              AND status IN ('published','offers_available','negotiating','awaiting_customer_approval'))`,
          [stamp, body.offerId, orderId, stamp, orderId, user.id]],
        [`UPDATE orders SET status=CASE
            WHEN NOT EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id AND status='pending')
              THEN 'published'
            WHEN EXISTS (SELECT 1 FROM offers WHERE order_id=orders.id
              AND status='pending' AND kind='negotiate') THEN 'negotiating'
            ELSE 'offers_available' END,
            updated_at=?
          WHERE id=? AND customer_id=?
            AND status IN ('published','offers_available','negotiating','awaiting_customer_approval')
            AND EXISTS (SELECT 1 FROM offers WHERE id=? AND order_id=orders.id
              AND status='rejected' AND updated_at=?)`,
          [stamp, orderId, user.id, body.offerId, stamp]],
        // Notify before the audit row lands: the shared guard requires
        // no rejected_by_customer audit yet, which is what makes both
        // the notification and the audit exactly-once.
        ...(rejectedOffer ? await ctx.notifyStatements(rejectedOffer.captain_id,
          'العميل رفض عرضك',
          `عرضك بأجرة ${rejectedOffer.fare} جنيهًا اترفض. ما اتبعتش عرض جديد تلقائيًا؛ لو الطلب لسه مفتوح تقدر تقرر بنفسك تبعت عرض تاني.`,
          orderId, rejectedGuard) : []),
        ctx.auditStatement(user.id, 'offer', body.offerId, 'rejected_by_customer',
          { orderId }, rejectedGuard),
      ]);
      if (!changesOf(results[0])) {
        const expired = await ctx.db.one(
          "SELECT id FROM offers WHERE id=? AND order_id=? AND status='expired'", body.offerId, orderId,
        );
        if (expired) throw httpError(409, 'انتهى العرض بالفعل', 'offer_expired');
        throw httpError(404, 'العرض غير متاح');
      }
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'transition') {
      ctx.requireRole(['captain']);
      const transitions = {
        en_route_pickup: ['captain_selected'],
        arrived_pickup: ['en_route_pickup'],
        purchased_or_received: ['arrived_pickup'],
        en_route_customer: ['purchased_or_received'],
        delivered: ['en_route_customer'],
      };
      const next = body.status;
      if (!transitions[next]) throw httpError(422, 'مرحلة غير صحيحة');
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      const rideCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', user.id);
      if (ctx.isProhibitedMotorcycleRide(order, rideCustomer, captain)
          && !['completed', 'cancelled'].includes(order.status)) {
        await ctx.recordSafetyViolation(captain, order, 'prohibited_motorcycle_transition_attempt');
        if (['delivered', 'disputed'].includes(order.status)) {
          const statements = [
            ["UPDATE delivery_confirmation_codes SET status='frozen', updated_at=? WHERE order_id=? AND status IN ('active','locked')", [nowIso(), orderId]],
          ];
          if (order.status === 'delivered') {
            statements.push(["UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=? AND status='delivered'", [nowIso(), orderId]]);
          }
          await ctx.db.batch(statements);
          await ctx.audit(user.id, 'order', orderId, 'disputed_waslny_safety', {});
        } else {
          await ctx.db.batch([
            ["UPDATE orders SET status='cancelled', cancelled_by=?, updated_at=? WHERE id=? AND status NOT IN ('completed','cancelled','delivered','disputed')", [user.id, nowIso(), orderId]],
            ["UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending'", [nowIso(), orderId]],
          ]);
          await ctx.audit(user.id, 'order', orderId, 'cancelled_waslny_safety', {});
        }
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      // Offline queue retry: if the first send landed but its
      // response was lost, repeating an already-reached stage
      // succeeds without a second notification, audit transition,
      // or delivery code. Backward/invalid moves still fail below.
      const stageChain = ['captain_selected', 'en_route_pickup', 'arrived_pickup', 'purchased_or_received', 'en_route_customer', 'delivered'];
      if (stageChain.includes(order.status)
        && stageChain.indexOf(order.status) >= stageChain.indexOf(next)) {
        return json(request, 200, { order: await ctx.orderView(order, user), duplicatePrevented: true });
      }
      if (next === 'purchased_or_received' && order.type === 'purchase') {
        throw httpError(422, 'سجّل الشراء من نموذج الشراء');
      }
      if (!transitions[next].includes(order.status)) {
        throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
      }
      await ctx.assertCaptainEligibleForOrder(order, rideCustomer, captain, { allowExpiredDocumentContinuation: true });
      if (next === 'delivered') ctx.requireDeliveryCodeSecret();
      const changed = await ctx.db.run(
        `UPDATE orders SET status=?, updated_at=? WHERE id=? AND status=? AND captain_id=?
           AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='active')`,
        next, nowIso(), orderId, order.status, user.id, user.id,
      );
      if (!changesOf(changed)) {
        const currentOrder = await ctx.getOrder(orderId);
        if (currentOrder.captain_id === user.id && stageChain.includes(currentOrder.status)
          && stageChain.indexOf(currentOrder.status) >= stageChain.indexOf(next)) {
          return json(request, 200, { order: await ctx.orderView(currentOrder, user), duplicatePrevented: true });
        }
        throw httpError(409, 'لا يمكن الانتقال لهذه المرحلة الآن');
      }
      await ctx.audit(user.id, 'order', orderId, `status:${order.status}->${next}`, {});
      if (next === 'delivered') await ctx.createDeliveryCode(await ctx.getOrder(orderId), user.id, 'captain_marked_delivered');
      await ctx.notify(order.customer_id, next === 'delivered' ? 'الكابتن وصل' : 'تحديث حالة الطلب',
        next === 'delivered' ? 'افتح طلبك وادّي الكابتن كود التأكيد المكوّن من 4 أرقام.' : `الحالة الآن: ${orderStageLabel(order.type, next)}`, orderId);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && action === 'purchase') {
      ctx.requireRole(['captain']);
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      if (order.type !== 'purchase') throw httpError(422, 'تسجيل الشراء والفاتورة لطلبات اشتريلي فقط');
      if (order.status !== 'arrived_pickup') throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
      await ctx.assertCaptainEligibleForOrder(
        order,
        await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id),
        await ctx.db.one('SELECT * FROM users WHERE id=?', user.id),
        { allowExpiredDocumentContinuation: true },
      );
      const actual = money(body.actualPurchaseAmount);
      if (actual === null || actual < 0 || actual > MAX_PURCHASE_EGP) throw httpError(422, `سعر الشراء غير صحيح أو أكبر من الحد المسموح ${MAX_PURCHASE_EGP} جنيهًا`);
      // Real content validation, not a prefix regex (Node parity):
      // HTML/SVG renamed to .png and polyglots are rejected, never stored.
      const invoiceImage = body.invoiceData
        ? ctx.validateRasterImageDataUrl(String(body.invoiceData), { label: 'صورة الفاتورة' }) : null;
      let substituteText = boundedTextInput(body.substituteText, 500);
      if (substituteText === null) throw httpError(422, 'نص البديل غير صحيح أو طويل جدًا');
      substituteText = substituteText || null;
      const decision = purchaseApprovalDecision({
        purchaseLimit: order.purchase_estimate,
        approvedPurchaseLimit: order.approved_purchase_limit ?? (order.price_approval_status === 'approved' ? order.actual_purchase_amount : null),
        approvedSubstituteText: order.approved_substitute_text ?? (order.price_approval_status === 'approved' ? order.substitute_text : null),
        actualPurchaseAmount: actual, substituteText,
      });
      const needsApproval = decision.needsApproval;
      const changed = await ctx.db.run(
        `UPDATE orders SET actual_purchase_amount=?, invoice_data=?, substitute_text=?,
         price_approval_status=?, status=?, updated_at=?
         WHERE id=? AND status='arrived_pickup' AND captain_id=?`,
        actual, needsApproval ? null : (invoiceImage?.dataUrl || null),
        substituteText || order.approved_substitute_text || (order.price_approval_status === 'approved' ? order.substitute_text : null),
        needsApproval ? 'pending' : 'approved',
        needsApproval ? 'awaiting_price_approval' : 'purchased_or_received',
        nowIso(), orderId, user.id,
      );
      if (!changesOf(changed)) throw httpError(409, 'سجّل الوصول لمكان الاستلام أولًا');
      await ctx.audit(user.id, 'order', orderId, needsApproval ? 'price_approval_requested' : 'purchase_recorded', {
        actualPurchaseAmount: actual, purchaseLimit: decision.purchaseLimit,
        authorizedLimit: decision.authorizedLimit, overBy: decision.overBy,
        substitute: substituteText, substituteChanged: decision.substituteChanged,
        beforePurchase: needsApproval,
      });
      await ctx.notify(
        order.customer_id,
        needsApproval ? 'موافقة مطلوبة قبل الشراء' : 'تم الشراء',
        needsApproval
          ? `الكابتن لقى السعر ${actual} جنيهًا، وحدك ${decision.authorizedLimit} جنيهًا${decision.overBy > 0 ? `، الفرق ${decision.overBy} جنيهًا` : ''}${substituteText ? `، والبديل المقترح: ${substituteText}` : ''}. وافق قبل ما يشتري أو ارفض.`
          : 'الكابتن اشترى وسجّل السعر النهائي.',
        orderId,
      );
      return json(request, 200, {
        order: await ctx.orderView(await ctx.getOrder(orderId), user),
        needsApproval, purchaseLimit: decision.purchaseLimit,
        authorizedLimit: decision.authorizedLimit, overBy: decision.overBy,
      });
    }

    if (method === 'POST' && action === 'price-approval') {
      ctx.requireRole(['customer']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (order.type !== 'purchase') throw httpError(422, 'موافقة السعر لطلبات اشتريلي فقط');
      if (order.status !== 'awaiting_price_approval') throw httpError(409, 'لا توجد موافقة سعر معلقة');
      if (typeof body.approved !== 'boolean') throw httpError(422, 'اختر الموافقة أو الرفض بوضوح');
      const approved = body.approved;
      // Approval authorizes the proposal BEFORE purchase; the captain
      // then buys and records the final price within the approved limit.
      // Rejection clears the proposal so it never enters the total.
      const changed = approved
        ? await ctx.db.run(
          `UPDATE orders SET approved_purchase_limit=actual_purchase_amount,
           approved_substitute_text=substitute_text,
           price_approval_status='approved', status='arrived_pickup', updated_at=?
           WHERE id=? AND status='awaiting_price_approval' AND customer_id=?`,
          nowIso(), orderId, user.id,
        )
        : await ctx.db.run(
          `UPDATE orders SET actual_purchase_amount=approved_purchase_limit, invoice_data=NULL,
           substitute_text=approved_substitute_text,
           price_approval_status=CASE WHEN approved_purchase_limit IS NOT NULL OR approved_substitute_text IS NOT NULL THEN 'approved' ELSE 'rejected' END,
           status='arrived_pickup', updated_at=?
           WHERE id=? AND status='awaiting_price_approval' AND customer_id=?`,
          nowIso(), orderId, user.id,
        );
      if (!changesOf(changed)) throw httpError(409, 'لا توجد موافقة سعر معلقة');
      await ctx.audit(user.id, 'order', orderId, approved ? 'price_approved' : 'price_rejected', {
        proposedPurchaseAmount: order.actual_purchase_amount, purchaseLimit: order.purchase_estimate,
        overBy: money(Math.max(0, (order.actual_purchase_amount || 0) - Math.max(order.purchase_estimate, order.approved_purchase_limit || 0))),
        substitute: order.substitute_text || null, beforePurchase: true,
      });
      await ctx.notify(order.captain_id, approved ? 'العميل وافق قبل الشراء' : 'العميل رفض الزيادة أو البديل',
        approved ? `تقدر تشتري لحد ${order.actual_purchase_amount} جنيهًا، وبعدها سجّل السعر النهائي.`
          : 'ما تشتريش بالسعر أو البديل المرفوض.', orderId);
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }

    if (method === 'POST' && (action === 'confirm-receipt' || action === 'delivery-code')) {
      ctx.requireRole(['customer']);
      await rateLimit(ctx, request, 'delivery-code', `${user.id}:${orderId}`);
      const requested = body.action === undefined || body.action === null || body.action === '' ? 'display' : body.action;
      if (!['display', 'renew', 'support'].includes(requested)) throw httpError(422, 'إجراء كود التأكيد غير صحيح', 'delivery_code_action_invalid');
      if (requested === 'support' && body.reason !== undefined && body.reason !== null
        && (typeof body.reason !== 'string' || body.reason.trim().length > 2000))
        throw httpError(422, 'اكتب سبب طلب مراجعة الدعم باختصار', 'delivery_code_support_reason_invalid');
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id) throw httpError(403, 'هذا ليس طلبك');
      if (order.status === 'completed') return json(request, 200, { order: await ctx.orderView(order, user), deliveryConfirmation: await ctx.deliveryConfirmationView(order, user) });
      if (order.status === 'disputed') {
        const error = httpError(409, 'الكود متوقف أثناء مراجعة الدعم للنزاع'); error.code = 'delivery_code_frozen'; throw error;
      }
      if (order.status !== 'delivered') throw httpError(409, 'كود التأكيد يظهر بعد وصول الكابتن');
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', order.captain_id);
      if (ctx.isProhibitedMotorcycleRide(order, user, captain)) {
        await ctx.recordSafetyViolation(captain, order, 'prohibited_motorcycle_completion_attempt');
        const safetyStamp = nowIso();
        await ctx.db.batch([
          ["UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=? AND status='delivered'",
            [safetyStamp, orderId]],
          [`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
            WHERE order_id=? AND status IN ('active','locked')
            AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='disputed' AND pre_dispute_status='delivered')`,
            [safetyStamp, orderId, orderId]],
        ]);
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (requested !== 'support') ctx.requireDeliveryCodeSecret();
      if (requested === 'support') {
        await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
        // One atomic batch (M-09): claim delivered->disputed, freeze the
        // code, open the dispute complaint + trust incident, audit and
        // notify — every step guarded by the claim, so racing completion
        // or a second support request leaves no orphan dispute complaint
        // on a completed order and never surfaces a raw unique-index 500.
        const stamp = nowIso();
        const complaintId = newId('cmp');
        const incidentId = newId('inc');
        const details = (typeof body.reason === 'string' && body.reason.trim()) || 'طلب مراجعة دعم لإتمام التسليم بدون كود';
        const classified = trustIncidentClassification('dispute');
        const orderGuard = { sql: "EXISTS (SELECT 1 FROM orders WHERE id=? AND status='disputed' AND pre_dispute_status='delivered')",
          params: [orderId] };
        const complaintGuard = { sql: "EXISTS (SELECT 1 FROM complaints WHERE id=? AND order_id=? AND category='dispute')",
          params: [complaintId, orderId] };
        const statements = [
          ["UPDATE orders SET pre_dispute_status='delivered', status='disputed', updated_at=? WHERE id=? AND status='delivered' AND customer_id=?",
            [stamp, orderId, user.id]],
          [`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
            WHERE order_id=? AND status IN ('active','locked') AND ${orderGuard.sql}`,
            [stamp, orderId, ...orderGuard.params]],
          [`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at)
            SELECT ?,?,?,?,'dispute',?,'open',?,?,? WHERE ${orderGuard.sql}`,
            [complaintId, orderId, user.id, order.captain_id, details,
              new Date(Date.now() + COMPLAINT_SLA_HOURS * 3600000).toISOString(), stamp, stamp, ...orderGuard.params]],
        ];
        if (order.captain_id) {
          statements.push(
            [`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
              SELECT ?,?,?,?,?,?,?,'reported',?,?,? WHERE ${complaintGuard.sql}`,
              [incidentId, order.captain_id, user.id, orderId, complaintId, classified.type, classified.severity,
                details, stamp, stamp, ...complaintGuard.params]],
            ctx.auditStatement(user.id, 'trust_incident', incidentId, 'reported',
              { complaintId, type: classified.type, severity: classified.severity }, complaintGuard),
          );
        }
        statements.push(ctx.auditStatement(user.id, 'order', orderId, 'delivery_code_support_exception', { complaintId }, complaintGuard));
        if (order.captain_id)
          statements.push(...await ctx.notifyStatements(order.captain_id, 'مراجعة دعم على التسليم',
            'توقف كود التأكيد مؤقتًا لمراجعة الدعم.', orderId, complaintGuard));
        let results;
        try { results = await ctx.db.batch(statements); }
        catch (error) {
          if (/unique|constraint/i.test(String(error?.message || error)))
            throw httpError(409, 'فيه نزاع مفتوح على الطلب ده بالفعل', 'dispute_already_open');
          throw error;
        }
        if (!changesOf(results?.[0]))
          throw httpError(409, 'لا يمكن فتح مراجعة دعم الآن', 'order_status_changed');
        return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user), complaintId, supportReview: true });
      }
      let row = await ctx.expireDeliveryCode(await ctx.latestDeliveryCode(orderId));
      if (row?.status === 'locked') {
        const error = httpError(423, 'الكود اتقفل بعد محاولات كتير. اطلب مراجعة الدعم من الطلب.');
        error.code = 'delivery_code_locked'; throw error;
      }
      if (requested === 'display' && row?.status === 'active') {
        const existing = await ctx.decryptDeliveryCode(row.code_ciphertext);
        const freshOrder = await ctx.getOrder(orderId);
        if (freshOrder.status !== 'delivered' || freshOrder.customer_id !== user.id)
          throw httpError(409, 'كود التأكيد بيظهر بعد الوصول؛ حدّث الطلب وجرّب تاني', 'order_status_changed');
        if (existing) {
          await ctx.audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: false });
          return json(request, 200, { order: await ctx.orderView(order, user), deliveryCode: existing,
            deliveryConfirmation: { ...(await ctx.deliveryConfirmationView(order, user)), expiresAt: row.expires_at } });
        }
      }
      const created = await ctx.createDeliveryCode(order, user.id, requested === 'renew' ? 'owner_renewal' : 'owner_display');
      await ctx.audit(user.id, 'order', orderId, 'delivery_code_displayed', { renewed: true });
      return json(request, 200, { order: await ctx.orderView(order, user), deliveryCode: created.code,
        deliveryConfirmation: { ...(await ctx.deliveryConfirmationView(order, user)), expiresAt: created.row.expires_at } });
    }

    if (method === 'POST' && action === 'delivery-code-verify') {
      ctx.requireRole(['captain']);
      await rateLimit(ctx, request, 'delivery-code-verify', `${user.id}:${orderId}`);
      const submitted = typeof body.code === 'string' ? body.code.trim() : '';
      if (!/^\d{4}$/.test(submitted)) throw httpError(422, 'اكتب كود التأكيد المكوّن من 4 أرقام', 'delivery_code_format_invalid');
      const order = await ctx.getOrder(orderId);
      if (order.captain_id !== user.id) throw httpError(403, 'هذا الطلب ليس مسندًا إليك');
      if (order.status === 'completed') { const repaired = await ctx.completeOrderWithDeliveryCode(order, user.id); return json(request, 200, { order: await ctx.orderView(repaired.order, user), alreadyCompleted: true, duplicatePrevented: true }); }
      await ctx.assertIncidentOpen('money');
      ctx.requireDeliveryCodeSecret();
      const rideCustomer = await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id);
      if (ctx.isProhibitedMotorcycleRide(order, rideCustomer, user)) {
        await ctx.recordSafetyViolation(user, order, 'prohibited_motorcycle_completion_attempt');
        await ctx.freezeDeliveryCode(orderId, user.id, 'waslny_safety');
        await ctx.db.run("UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=?", order.status, nowIso(), orderId);
        throw httpError(403, WASLNY_SAFETY_REASON);
      }
      if (order.status === 'disputed' || order.status === 'cancelled') {
        const error = httpError(409, 'الكود متوقف لأن الطلب في نزاع أو ملغي'); error.code = 'delivery_code_frozen'; throw error;
      }
      if (order.status !== 'delivered') throw httpError(409, 'الكود يتأكد بعد الوصول فقط');
      const row = await ctx.expireDeliveryCode(await ctx.latestDeliveryCode(orderId));
      if (!row || ['expired', 'superseded', 'consumed'].includes(row.status)) {
        const error = httpError(410, 'الكود انتهى أو اتبدل. اطلب من العميل يعرض كودًا جديدًا.'); error.code = 'delivery_code_expired'; throw error;
      }
      if (row.status === 'locked') {
        const error = httpError(423, 'الكود اتقفل ومراجعة الدعم مطلوبة.'); error.code = 'delivery_code_locked'; throw error;
      }
      if (row.status !== 'active') {
        const error = httpError(409, 'الكود متوقف مؤقتًا.'); error.code = 'delivery_code_frozen'; throw error;
      }
      const actual = hexToBytes(await ctx.deliveryCodeHash(orderId, row.code_salt, submitted, row.hash_algo));
      const expected = hexToBytes(row.code_hash);
      let diff = actual.length === expected.length ? 0 : 1;
      for (let i = 0; i < Math.min(actual.length, expected.length); i++) diff |= actual[i] ^ expected[i];
      if (diff !== 0) {
        const attempts = row.attempts + 1;
        const locked = attempts >= row.max_attempts;
        const changed = await ctx.db.run(
          `UPDATE delivery_confirmation_codes SET attempts=?, status=?, locked_at=?, updated_at=?
           WHERE id=? AND status='active' AND attempts=?`,
          attempts, locked ? 'locked' : 'active', locked ? nowIso() : null, nowIso(), row.id, row.attempts);
        if (!changesOf(changed)) throw httpError(409, 'الكود اتغير، اطلب الكود الحالي من العميل');
        await ctx.audit(user.id, 'order', orderId, locked ? 'delivery_code_locked' : 'delivery_code_rejected',
          { attempts, attemptsRemaining: Math.max(0, row.max_attempts - attempts) });
        if (locked) await ctx.notify(order.customer_id, 'كود التأكيد اتقفل', 'اطلب مراجعة الدعم من الطلب لإتمام التسليم.', orderId);
        const error = httpError(locked ? 423 : 422,
          locked ? 'الكود اتقفل بعد 5 محاولات. مراجعة الدعم مطلوبة.' : `الكود غير صحيح. باقي ${Math.max(0, row.max_attempts - attempts)} محاولة.`);
        error.code = locked ? 'delivery_code_locked' : 'delivery_code_invalid';
        error.attemptsRemaining = Math.max(0, row.max_attempts - attempts);
        error.deliveryConfirmation = { required: true, status: locked ? 'locked' : 'active', attemptsRemaining: error.attemptsRemaining, locked, supportReview: locked };
        throw error;
      }
      const updated = await ctx.completeOrderWithDeliveryCode(order, user.id, row.id);
      return json(request, 200, {
        order: await ctx.orderView(updated.order, user),
        alreadyCompleted: updated.alreadyCompleted,
        duplicatePrevented: updated.alreadyCompleted,
      });
    }

    if (method === 'POST' && action === 'cancel') {
      ctx.requireRole(SWITCHABLE_ROLES);
      await rateLimit(ctx, request, 'order-cancel', user.id);
      const cancellation = cancellationInput(body);
      const order = await ctx.getOrder(orderId);
      const isParty = order.customer_id === user.id || order.captain_id === user.id;
      if (!isParty && !(await ctx.hasCap('orders.manage'))) {
        throw httpError(403, 'لا يمكنك إلغاء هذا الطلب', 'order_cancel_forbidden');
      }
      // Assigned-captain cancel before execution started reopens the
      // order for new offers (Node parity): assignment and fee snapshot
      // clear in one guarded batch, the accepted offer closes as
      // captain_cancelled, the reason stays in the internal audit, and
      // the customer hears only that we are finding another captain.
      if (order.captain_id === user.id && order.customer_id !== user.id
        && orderTransitionAllowed('captain_reopen', order.status)) {
        const stamp = nowIso();
        const reopenToken = newId('can');
        const guard = {
          sql: `EXISTS (SELECT 1 FROM orders WHERE id=? AND status='published'
            AND captain_id IS NULL AND cancellation_token=?)`,
          params: [orderId, reopenToken],
        };
        const results = await ctx.db.batch([
          [`UPDATE orders SET status='published', captain_id=NULL, final_fare=NULL,
              standard_platform_fee=NULL, assignment_token=NULL, promised_minutes=NULL,
              cancellation_token=?, updated_at=?
            WHERE id=? AND status=? AND captain_id=?`,
            [reopenToken, stamp, orderId, order.status, user.id]],
          [`UPDATE offers SET status='captain_cancelled', updated_at=?
            WHERE order_id=? AND captain_id=? AND status='accepted' AND ${guard.sql}`,
            [stamp, orderId, user.id, ...guard.params]],
          [`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
            WHERE order_id=? AND status IN ('active','locked') AND ${guard.sql}`,
            [stamp, orderId, ...guard.params]],
          ctx.auditStatement(user.id, 'order', orderId, 'captain_cancelled_reopened', {
            reason: cancellation.reason, category: cancellation.category,
            previousStatus: order.status,
          }, guard),
        ]);
        if (!changesOf(results[0])) {
          throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
        }
        const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const reopens = (await ctx.db.one(`SELECT COUNT(*) c FROM audit_log
          WHERE actor_id=? AND action='captain_cancelled_reopened' AND created_at>=?`,
          user.id, dayAgo)).c;
        if (reopens >= 4) {
          await ctx.recordFraudSignal({ userId: user.id, type: 'cancellation_burst',
            severity: 'medium',
            details: { captainReopens24h: reopens, previousStatus: order.status },
            flagReason: 'cancellation_burst_review', orderId });
        }
        await ctx.notify(order.customer_id, 'بندور على كابتن تاني',
          'الكابتن اللي اخترته مش هيقدر يكمل. طلبك رجع مفتوح لعروض كباتن تانيين، ومفيش سبب مرفق.', orderId);
        return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
      }
      if (order.captain_id === user.id && order.customer_id !== user.id
        && !CUSTOMER_DECISION_STATUSES.includes(order.status)) {
        throw httpError(409, 'الطلب بدأ خلاص. كلم الدعم.', 'captain_cancel_started');
      }
      if (!orderTransitionAllowed('party_cancel', order.status)) {
        throw httpError(409, order.status === 'disputed' ? 'الطلب في نزاع مفتوح؛ الإدارة تقرر استكماله أو إلغاءه بعد المراجعة' : 'لا يمكن الإلغاء في هذه المرحلة؛ افتح نزاعًا عند الحاجة');
      }
      const stamp = nowIso();
      const cancellationToken = newId('can');
      const cancelGuard = {
        sql: `EXISTS (SELECT 1 FROM orders WHERE id=? AND status='cancelled'
          AND cancellation_token=?)`,
        params: [orderId, cancellationToken],
      };
      const actorLabel = !isParty ? 'الإدارة'
        : user.id === order.customer_id ? 'العميل' : 'الكابتن';
      const deliveryStatus = ctx.providers.push.configured
        ? 'pending_provider' : 'skipped_provider_not_configured';
      // One D1 batch: guarded cancellation claim (exact previous status
      // + party/admin) with the real reason/category, pending-offer
      // rejection, delivery-code freeze, audits, and other-party
      // notifications/outbox — all gated by this attempt's
      // cancellation_token. Recipients are derived in SQL after the
      // offer rejection, so a captain whose offer landed just before
      // cancellation is notified too. Cancellation alone creates no
      // trust incident or automatic penalty.
      const results = await ctx.db.batch([
        [`UPDATE orders SET status='cancelled', cancelled_by=?, cancellation_token=?,
            cancellation_reason=?, cancellation_category=?, cancelled_at=?, updated_at=?
          WHERE id=? AND status=?
            AND (?=1 OR customer_id=? OR captain_id=?)`,
          [user.id, cancellationToken, cancellation.reason, cancellation.category,
            stamp, stamp, orderId, order.status, isParty ? 0 : 1, user.id, user.id]],
        [`UPDATE offers SET status='rejected', updated_at=?
          WHERE order_id=? AND status='pending' AND ${cancelGuard.sql}`,
          [stamp, orderId, ...cancelGuard.params]],
        [`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
          WHERE order_id=? AND status IN ('active','locked') AND ${cancelGuard.sql}`,
          [stamp, orderId, ...cancelGuard.params]],
        ctx.auditStatement(user.id, 'order', orderId, 'cancelled', {
          reason: cancellation.reason, category: cancellation.category,
          previousStatus: order.status, cancelledByRole: user.role,
        }, cancelGuard),
        ctx.auditStatement(user.id, 'order', orderId, 'delivery_code_frozen',
          { reason: 'order_cancelled' }, {
            sql: `EXISTS (SELECT 1 FROM delivery_confirmation_codes
              WHERE order_id=? AND status='frozen' AND updated_at=?)
              AND ${cancelGuard.sql}`,
            params: [orderId, stamp, ...cancelGuard.params],
          }),
        [`INSERT INTO notifications(id,user_id,title,body,order_id,category,is_read,created_at)
          SELECT 'ntf_' || substr(?,5) || '_' || recipient_id,
            recipient_id, 'اتلغى الطلب', ?, ?, 'orders', 0, ?
          FROM (
            SELECT customer_id AS recipient_id FROM orders
              WHERE id=? AND cancellation_token=? AND customer_id<>?
            UNION
            SELECT captain_id AS recipient_id FROM orders
              WHERE id=? AND cancellation_token=?
                AND captain_id IS NOT NULL AND captain_id<>?
            UNION
            SELECT captain_id AS recipient_id FROM offers
              WHERE order_id=? AND status='rejected' AND updated_at=? AND captain_id<>?
          )`,
          [cancellationToken,
            isParty ? `${actorLabel} لغى الطلب، ومفيش سبب مرفق.`
              : `${actorLabel} لغى الطلب. السبب: ${cancellation.reason}`,
            orderId, stamp,
            orderId, cancellationToken, user.id,
            orderId, cancellationToken, user.id,
            orderId, stamp, user.id]],
        [`INSERT OR IGNORE INTO notification_deliveries
            (id,notification_id,user_id,device_id,channel,status,attempts,created_at,updated_at)
          SELECT 'dlv_' || substr(?,5) || '_' || d.id, n.id, n.user_id, d.id,
            'fcm', ?, 0, ?, ?
          FROM notifications n
          JOIN push_devices d ON d.user_id=n.user_id AND d.status='active'
          WHERE n.order_id=?
            AND substr(n.id,1,4+length(substr(?,5))+1)
              = 'ntf_' || substr(?,5) || '_'`,
          [cancellationToken, deliveryStatus, stamp, stamp,
            orderId, cancellationToken, cancellationToken]],
      ]);
      if (!changesOf(results[0])) {
        throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
      }
      // Stage-aware burst review (Node parity): many self-cancellations
      // in a day, or several after a captain was assigned, go to a
      // human; no trust incident or automatic penalty.
      if (isParty) {
        const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const burst = await ctx.db.one(`SELECT COUNT(*) c,
          SUM(CASE WHEN captain_id IS NOT NULL THEN 1 ELSE 0 END) late
          FROM orders WHERE cancelled_by=? AND status='cancelled' AND cancelled_at>=?`,
          user.id, dayAgo);
        if (burst.c >= 8 || (burst.late || 0) >= 4) {
          await ctx.recordFraudSignal({ userId: user.id, type: 'cancellation_burst',
            severity: 'medium',
            details: { cancellations24h: burst.c, lateCancellations24h: burst.late || 0,
              previousStatus: order.status },
            flagReason: 'cancellation_burst_review', orderId });
        }
      }
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user) });
    }
    if (method === 'POST' && action === 'dispute') {
      ctx.requireRole(['customer', 'captain']);
      const disputeReason = typeof body.reason === 'string' ? body.reason.trim().replace(/\s+/g, ' ') : '';
      if (disputeReason.length < 3 || disputeReason.length > 500) {
        throw httpError(422, 'اكتب سبب النزاع باختصار', 'dispute_reason_required');
      }
      if (body.category !== undefined && body.category !== null && body.category !== ''
        && !TRUST_INCIDENT_TYPES.includes(body.category))
        throw httpError(422, 'تصنيف النزاع غير صحيح', 'dispute_category_invalid');
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
      if (!orderTransitionAllowed('dispute', order.status)) throw httpError(409, 'لا يمكن فتح نزاع على طلب منتهي أو متنازع عليه بالفعل');
      // One D1 batch: order transition + code freeze + complaint
      // (category always 'dispute'; detailed type only classifies the
      // incident) + incident + audits. The partial unique index on one
      // open dispute per order makes a concurrent second dispute roll
      // the whole batch back instead of leaving a disputed order
      // without (or with two) complaint files.
      const stamp = nowIso();
      const complaintId = newId('cmp');
      const incidentId = newId('inc');
      const againstId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      const detailCategory = TRUST_INCIDENT_TYPES.includes(body.category) ? body.category : null;
      const classified = trustIncidentClassification(detailCategory || 'dispute');
      const orderGuard = { sql: `EXISTS (SELECT 1 FROM orders WHERE id=? AND status='disputed' AND pre_dispute_status=?)`,
        params: [orderId, order.status] };
      const complaintGuard = { sql: `EXISTS (SELECT 1 FROM complaints WHERE id=? AND order_id=? AND category='dispute')`,
        params: [complaintId, orderId] };
      const statements = [
        [`UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=? WHERE id=? AND status=?`,
          [order.status, stamp, orderId, order.status]],
        ctx.auditStatement(user.id, 'order', orderId, `status:${order.status}->disputed`,
          { reason: disputeReason }, orderGuard),
        [`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
          WHERE order_id=? AND status IN ('active','locked') AND ${orderGuard.sql}`,
          [stamp, orderId, ...orderGuard.params]],
        [`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at)
          SELECT ?,?,?,?,'dispute',?,'open',?,?,? WHERE ${orderGuard.sql}`,
          [complaintId, orderId, user.id, againstId, disputeReason,
            new Date(Date.now()+COMPLAINT_SLA_HOURS*3600000).toISOString(), stamp, stamp, ...orderGuard.params]],
      ];
      if (againstId) {
        statements.push(
          [`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
            SELECT ?,?,?,?,?,?,?,'reported',?,?,? WHERE ${complaintGuard.sql}`,
            [incidentId, againstId, user.id, orderId, complaintId, classified.type, classified.severity,
              disputeReason, stamp, stamp, ...complaintGuard.params]],
          ctx.auditStatement(user.id, 'trust_incident', incidentId, 'reported',
            { complaintId, type: classified.type, severity: classified.severity }, complaintGuard),
        );
        if (classified.type === 'safety') statements.push(...safetyHoldStatements({
          reporterId: user.id, targetId: againstId, complaintId, incidentId, orderId }));
      }
      let results;
      try { results = await ctx.db.batch(statements); }
      catch (error) {
        if (/unique|constraint/i.test(String(error?.message || error))) {
          throw httpError(409, 'فيه نزاع مفتوح على الطلب ده بالفعل', 'dispute_already_open');
        }
        throw error;
      }
      if (!changesOf(results[0])) throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
      return json(request, 200, { order: await ctx.orderView(await ctx.getOrder(orderId), user),
        complaintId, trustIncidentId: againstId ? incidentId : null });
    }

    if (method === 'POST' && action === 'rating') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      if (order.status !== 'completed') throw httpError(409, 'التقييم بعد اكتمال الطلب فقط');
      const ratingWindowEndsAt = ratingDeadline(order.completed_at || order.updated_at || order.created_at);
      if (!ratingWindowEndsAt || Date.now() >= new Date(ratingWindowEndsAt).getTime()) {
        const error = httpError(409, 'انتهت مدة التقييم بعد 7 أيام من اكتمال الطلب');
        error.code = 'rating_window_closed';
        throw error;
      }
      const rating = validateRatingInput(body);
      if (!rating.ok) throw httpError(422, rating.errors[0]);
      const rateeId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      if (!rateeId || rateeId === user.id) throw httpError(409, 'لا يوجد طرف آخر لتقييمه في هذا الطلب');
      try {
        await ctx.db.run(
          'INSERT INTO ratings VALUES(?,?,?,?,?,?,?,?)',
          newId('rat'), orderId, user.id, rateeId, rating.stars,
          JSON.stringify(rating.tags), rating.comment, nowIso(),
        );
      } catch (error) {
        if (/unique|constraint/i.test(String(error?.message || error))) {
          throw httpError(409, 'قيّمت هذا الطلب بالفعل');
        }
        throw error;
      }
      // A revealed pair must not stay stale in the 60s public ranking
      // cache; the first blind rating also invalidates harmlessly.
      const rankingCache = rankingsCacheFor(env.DB);
      rankingCache.captains = null; rankingCache.customers = null;
      // Collusion pattern for human review (Node parity): long all-5-star
      // pair history, or one rater supplying almost all ratings. Repeat
      // weighting already discounts the score; trust never changes here.
      const pair = await ctx.db.one(`SELECT COUNT(*) c,
        SUM(CASE WHEN stars=5 THEN 1 ELSE 0 END) five FROM ratings
        WHERE (rater_id=? AND ratee_id=?) OR (rater_id=? AND ratee_id=?)`,
        user.id, rateeId, rateeId, user.id);
      const concentrated = await ctx.db.one(`SELECT COUNT(*) total,
        SUM(CASE WHEN rater_id=? THEN 1 ELSE 0 END) from_rater
        FROM ratings WHERE ratee_id=?`, user.id, rateeId);
      if ((pair.c >= 6 && pair.five === pair.c)
        || (rating.stars === 5 && concentrated.total >= 5
          && concentrated.from_rater / concentrated.total >= 0.8)) {
        await ctx.recordFraudSignal({ userId: rateeId, relatedUserId: user.id,
          type: 'rating_collusion_pattern',
          hashValue: [user.id, rateeId].sort().join(':'), severity: 'medium',
          details: { pairRatings: pair.c, pairFiveStar: pair.five,
            rateeRatings: concentrated.total, fromThisRater: concentrated.from_rater },
          flagReason: 'rating_collusion_review', orderId });
      }
      // Blind until both parties rate or the window ends: no notification,
      // no stars/comment/tags in audit metadata, and no automatic penalty.
      await ctx.audit(user.id, 'rating', orderId, 'created', { rateeId, commentFiltered: Boolean(rating.commentFiltered) });
      return json(request, 201, { ok: true, myRatingSubmitted: true, ratingWindowEndsAt,
        commentFiltered: Boolean(rating.commentFiltered) });
    }

    if (method === 'POST' && action === 'complaint') {
      ctx.requireRole(['customer', 'captain']);
      const order = await ctx.getOrder(orderId);
      if (order.customer_id !== user.id && order.captain_id !== user.id) {
        throw httpError(403, 'لست طرفًا في هذا الطلب');
      }
      await rateLimit(ctx, request, 'complaint', `${user.id}:${orderId}`);
      const category = body.category === undefined || body.category === null || body.category === ''
        ? 'other' : typeof body.category === 'string' ? body.category.trim().toLowerCase() : '';
      // 'dispute' is not a complaint category here (M-10): it would
      // occupy the one-open-dispute slot without disputing the order.
      if (category === 'dispute') throw httpError(422, 'افتح نزاعًا من زر النزاع في الطلب بدل تصنيف الشكوى كنزاع', 'complaint_dispute_use_dispute_endpoint');
      if (![...TRUST_INCIDENT_TYPES, 'general', 'price', 'behavior', 'quality'].includes(category)) throw httpError(422, 'نوع الشكوى غير صحيح');
      const details = typeof body.details === 'string' ? body.details.trim() : '';
      if (details.length < 3 || details.length > 2000) throw httpError(422, 'اكتب تفاصيل الشكوى من 3 إلى 2000 حرف', 'complaint_details_invalid');
      const stamp = nowIso();
      const complaintId = newId('cmp');
      const incidentId = newId('inc');
      const againstId = user.id === order.customer_id ? order.captain_id : order.customer_id;
      const classified = trustIncidentClassification(category);
      const complaintGuard = { sql: 'EXISTS (SELECT 1 FROM complaints WHERE id=?)', params: [complaintId] };
      const statements = [
        [`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [complaintId, orderId, user.id, againstId, category, details,
            'open', new Date(Date.now()+COMPLAINT_SLA_HOURS*3600000).toISOString(), stamp, stamp]],
      ];
      if (againstId) {
        statements.push(
          [`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
            SELECT ?,?,?,?,?,?,?,'reported',?,?,? WHERE ${complaintGuard.sql}`,
            [incidentId, againstId, user.id, orderId, complaintId, classified.type, classified.severity,
              details, stamp, stamp, ...complaintGuard.params]],
          ctx.auditStatement(user.id, 'trust_incident', incidentId, 'reported',
            { complaintId, type: classified.type, severity: classified.severity }, complaintGuard),
        );
      }
      statements.push(ctx.auditStatement(user.id, 'complaint', complaintId, 'created',
        { orderId, category, trustIncidentId: againstId ? incidentId : null }, complaintGuard));
      if (category === 'safety' && againstId) statements.push(...safetyHoldStatements({
        reporterId: user.id, targetId: againstId, complaintId, incidentId, orderId }));
      await ctx.db.batch(statements);
      const heldRow = category === 'safety' && againstId
        ? await ctx.db.one('SELECT order_suspended_until, suspension_reason FROM users WHERE id=?', againstId) : null;
      const heldNow = heldRow?.order_suspended_until && new Date(heldRow.order_suspended_until) > new Date()
        && heldRow.suspension_reason === SAFETY_HOLD_REASON;
      return json(request, 201, { complaintId, trustIncidentId: againstId ? incidentId : null, message: category === 'safety'
        ? (heldNow ? 'وصل بلاغ السلامة. الطرف التاني موقوف احتياطيًا عن الطلبات الجديدة لحد مراجعة الإدارة، من غير أثر على الثقة قبل الإثبات.'
          : 'وصل بلاغ السلامة للإدارة للمراجعة، من غير أثر على الثقة قبل الإثبات.')
        : 'وصلت الشكوى. لا تؤثر في الثقة إلا إذا ثبتت بعد مراجعة الإدارة.' });
    }
  }

  if (method === 'GET' && pathname === '/api/captain/points') {
    ctx.requireRole(['captain']);
    await ctx.expirePointPurchases();
    return json(request, 200, {
      points: await ctx.pointState(user.id),
      purchases: (await ctx.db.all(
        'SELECT * FROM point_purchases WHERE captain_id=? ORDER BY created_at DESC', user.id,
      )).map((row) => ctx.purchaseView(row)),
      ledger: await ctx.db.all(
        'SELECT * FROM ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id,
      ),
    });
  }
  if (method === 'POST' && pathname === '/api/captain/points/purchase') {
    ctx.requireRole(['captain']);
    await rateLimit(ctx, request, 'point-purchase', user.id);
    // Strict JSON types (Node parity): [2], true and "2" must never
    // coerce into a quantity the captain did not actually confirm.
    const points = body.points === undefined ? 1 : body.points;
    if (typeof points !== 'number' || !Number.isInteger(points) || points < 1 || points > 100) {
      throw httpError(422, 'عدد النقاط من 1 إلى 100', 'points_invalid');
    }
    const amount = points * EXTRA_NEGOTIATION_PRICE;
    const rawIdempotencyKey = request.headers.get('Idempotency-Key') || body.idempotencyKey;
    const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey.trim() : '';
    if (!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) {
      throw httpError(422, 'مفتاح عدم التكرار مطلوب لشراء النقاط', 'idempotency_key_required');
    }
    const rawPaymentReference = body.paymentReference || body.transferReference;
    if (rawPaymentReference !== undefined && rawPaymentReference !== null
      && rawPaymentReference !== '' && typeof rawPaymentReference !== 'string') {
      throw httpError(422, 'مرجع التحويل غير صحيح', 'transfer_reference_invalid');
    }
    const paymentReference = ctx.cleanPurchaseReference(rawPaymentReference);
    if (paymentReference && ctx.looksLikeCardSecret(paymentReference)) {
      throw httpError(422, 'متكتبش رقم الكارت ولا رمزه. اكتب رقم عملية التحويل بس.', 'card_data_forbidden');
    }
    if (paymentReference && !ctx.validPurchaseReference(paymentReference)) {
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
    const existing = await ctx.db.one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
    if (existing) {
      if (existing.captain_id !== user.id || existing.points !== points
        || (expectedAmount !== null && expectedAmount !== existing.amount)
        || (paymentReference && ctx.cleanPurchaseReference(existing.payment_reference) !== paymentReference)) {
        throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
      }
      await ctx.expirePointPurchases(existing.id);
      return json(request, 200, {
        purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', existing.id)),
        duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.',
      });
    }
    if (expectedAmount !== null && expectedAmount !== amount) {
      throw httpError(409, 'المبلغ اتغير عن اللي شفته. راجع الإجمالي وأكّد من جديد.', 'amount_changed');
    }
    await ctx.assertIncidentOpen('money');
    const purchaseId = newId('pay');
    const stamp = nowIso();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const payment = ctx.providers.payment;
    // Credentials without a checkout adapter cannot create a provider
    // checkout, so the purchase waits for manual review, not a gateway.
    const providerStatus = payment.checkoutAvailable ? 'pending_provider' : 'pending_manual_review';
    try {
      await ctx.db.batch([
        [`INSERT INTO point_purchases
          (id,captain_id,points,amount,status,payment_reference,provider,provider_status,currency,idempotency_key,expires_at,created_at,updated_at)
         VALUES(?,?,?,?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [purchaseId, user.id, points, amount, paymentReference || null,
            payment.checkoutAvailable ? payment.provider : null,
            providerStatus, payment.currency, idempotencyKey, expiresAt, stamp, stamp]],
        ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
          [newId('aud'), user.id, 'point_purchase', purchaseId, 'created_pending_payment',
            JSON.stringify(sanitizeMetadata({ points, amount, provider: payment.provider, credentialsConfigured: payment.credentialsConfigured, adapterImplemented: payment.adapterImplemented, checkoutAvailable: payment.checkoutAvailable, providerStatus, expiresAt })), stamp]],
      ]);
    } catch (error) {
      const duplicate = await ctx.db.one('SELECT * FROM point_purchases WHERE idempotency_key=?', idempotencyKey);
      if (duplicate && duplicate.captain_id === user.id && duplicate.points === points
        && (expectedAmount === null || expectedAmount === duplicate.amount)
        && (!paymentReference
          || ctx.cleanPurchaseReference(duplicate.payment_reference) === paymentReference)) {
        return json(request, 200, { purchase: ctx.purchaseView(duplicate), duplicatePrevented: true, message: 'طلب الشراء مسجل بالفعل.' });
      }
      if (duplicate) throw httpError(409, 'مفتاح عدم التكرار مستخدم لطلب مختلف', 'idempotency_key_conflict');
      throw error;
    }
    return json(request, 201, {
      purchase: ctx.purchaseView(await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId)),
      message: payment.checkoutAvailable ? 'تم إنشاء طلب الشراء بانتظار تأكيد بوابة الدفع.'
        : 'تم تسجيل طلب شراء النقاط. ستُضاف النقاط بعد تأكيد الدفع أو مراجعة الإدارة.',
    });
  }

  const captainProfile = pathname.match(/^\/api\/captains\/([^/]+)\/profile$/);
  if (method === 'GET' && captainProfile) {
    await rateLimit(ctx, request, 'public-captain-profile', user?.id || '');
    let captainId = captainProfile[1];
    try { captainId = decodeURIComponent(captainId); } catch { /* malformed id matches nobody */ }
    const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', captainId);
    if (!captain || captain.status !== 'active' || captain.deleted_at || captain.closed_at
      || !hasGrantedRole(captain, 'captain')) {
      throw httpError(404, 'الكابتن غير موجود', 'captain_not_found');
    }
    return json(request, 200, { captain: await ctx.publicCaptainProfile(captain) });
  }
  if (method === 'GET' && pathname === '/api/rankings/captains') {
    await rateLimit(ctx, request, 'public-rankings', user?.id || '');
    const cache = rankingsCacheFor(env.DB);
    if (cache?.captains && Date.now() - cache.captains.at < 60000) {
      return json(request, 200, cache.captains.payload);
    }
    // DB-11: eligibility (50 effective completed) is computed in SQL and
    // candidates are capped before any per-user work; stats then load in a
    // constant number of batch queries. No full users scan in JS.
    const rows = await ctx.db.all(`WITH per_counterparty AS (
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
      RANKING_MIN_COMPLETED, nowIso(), nowIso());
    const statsByKey = await ctx.userStatsBatch(rows.map((row) => ({ user: row, role: 'captain' })));
    const captains = rows.map((row) => {
      const stats = statsByKey.get(`${row.id}|captain`);
      const trust = ctx.trustForUser({ ...row, role: 'captain' }, stats, 'counterparty');
      return { id: row.id, name: row.name, stats: publicTrustStats(stats), trust,
        effectiveCompletedOrders: stats.effectiveCompletedOrders,
        rankingScore: captainScore(stats),
        rankingEligible: (stats.effectiveCompletedOrders ?? stats.completedOrders) >= RANKING_MIN_COMPLETED };
    }).filter((captain) => captain.rankingEligible)
      .sort(compareCaptainRanking).slice(0, 100).map(publicCaptainRanking);
    const payload = { captains, minimumCompletedOrders: RANKING_MIN_COMPLETED, minimumEffectiveCompletedOrders: RANKING_MIN_COMPLETED };
    if (cache) cache.captains = { at: Date.now(), payload };
    return json(request, 200, payload);
  }
  if (method === 'GET' && pathname === '/api/rankings/customers') {
    await rateLimit(ctx, request, 'public-rankings', user?.id || '');
    const cache = rankingsCacheFor(env.DB);
    if (cache?.customers && Date.now() - cache.customers.at < 60000) {
      return json(request, 200, cache.customers.payload);
    }
    const rows = await ctx.db.all(`SELECT u.* FROM users u
      JOIN (SELECT customer_id, COUNT(*) completed FROM orders
        WHERE status='completed' GROUP BY customer_id) done ON done.customer_id=u.id
      WHERE u.role='customer' AND u.status='active' AND done.completed>=?
      ORDER BY done.completed DESC, u.id ASC LIMIT 300`, TRUST_NEW_COMPLETED);
    const statsByKey = await ctx.userStatsBatch(rows.map((row) => ({ user: row, role: 'customer' })));
    const customers = rows.map((row) => {
      const stats = statsByKey.get(`${row.id}|customer`);
      const trust = ctx.trustForUser({ ...row, role: 'customer' }, stats, 'counterparty');
      return publicCustomerRanking({ id: row.id, name: row.name,
        stats: publicTrustStats(stats), trust,
        activityRank: activityRank(stats, 'customer'), rankingScore: trust.score });
    }).filter((customer) => customer.stats.customerCompletedOrders >= TRUST_NEW_COMPLETED
        && customer.trust.score !== null)
      .sort((a, b) => b.rankingScore - a.rankingScore || (a.id < b.id ? -1 : 1))
      .slice(0, 100);
    const payload = { customers, minimumCompletedOrders: TRUST_NEW_COMPLETED };
    if (cache) cache.customers = { at: Date.now(), payload };
    return json(request, 200, payload);
  }
  if (method === 'GET' && pathname === '/api/places/search') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'places', user.id);
    const q = String(url.searchParams.get('q') || '').trim();
    if (q.length < 2 || q.length > 120) throw httpError(422, 'اكتب اسم المكان');
    const bias = validatePin({ biasLat: url.searchParams.get('lat'), biasLng: url.searchParams.get('lng'), biasPinConfirmed: true }, 'bias', 'موقع البحث', []);
    const cacheKey = await ctx.searchCacheKey(user.id, q, bias);
    const cachedSearch = await ctx.nominatimCacheGet(cacheKey, NOMINATIM_SEARCH_CACHE_MS);
    if (cachedSearch) return json(request, 200, { ...ctx.withSearchDistances(cachedSearch, bias), cached: true });
    if (!(await ctx.claimNominatimGate())) return json(request, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
    const params = new URLSearchParams({ format: 'jsonv2', limit: '6', 'accept-language': 'ar', countrycodes: 'eg', q });
    if (bias.lat !== null) {
      const biasLat = Math.round(bias.lat * 100) / 100;
      const biasLng = Math.round(bias.lng * 100) / 100;
      params.set('viewbox', `${biasLng - 0.35},${biasLat + 0.35},${biasLng + 0.35},${biasLat - 0.35}`);
    }
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!response || !response.ok) return json(request, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'place_search_unavailable' });
    // Chaos: a malformed/partial upstream body is "unavailable", never a
    // 500 and never a silently wrong coordinate sent to a captain.
    const rawPlaces = await response.json().catch(() => null);
    if (!Array.isArray(rawPlaces)) return json(request, 200, { places: [], cached: false, fallback: 'manual', fallbackReason: 'place_search_unavailable' });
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
    await ctx.nominatimCacheSet(cacheKey, payload);
    return json(request, 200, { ...ctx.withSearchDistances(payload, bias), cached: false });
  }

  if (method === 'GET' && pathname === '/api/places/reverse') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'places-reverse', user.id);
    const lat = Number(url.searchParams.get('lat')); const lng = Number(url.searchParams.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw httpError(422, 'إحداثيات الموقع غير صحيحة');
    const cacheKey = await ctx.reverseCacheKey(user.id, lat, lng);
    const cached = await ctx.nominatimCacheGet(cacheKey);
    // The stored value holds no coordinates; echo this request's own.
    if (cached) return json(request, 200, { address: cached.address || null, lat, lng,
      provider: cached.provider || 'OpenStreetMap', cached: true, attribution: '© OpenStreetMap contributors' });
    if (!(await ctx.claimNominatimGate())) {
      return json(request, 200, { address: null, cached: false, fallback: 'manual', fallbackReason: 'rate_limited', attribution: '© OpenStreetMap contributors' });
    }
    const params = new URLSearchParams({ format: 'jsonv2', lat: lat.toFixed(4), lon: lng.toFixed(4), 'accept-language': 'ar', zoom: '18' });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers: { 'User-Agent': 'CaptainIngobia/0.1 (https://ingobia.pages.dev)' },
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!response || !response.ok) return json(request, 200, { address: null, cached: false, fallback: 'manual', fallbackReason: 'reverse_unavailable', attribution: '© OpenStreetMap contributors' });
    const data = await response.json().catch(() => ({}));
    const payload = { address: typeof data?.display_name === 'string' && data.display_name ? data.display_name : null, lat, lng, provider: 'OpenStreetMap' };
    // Cache the address only: precise coordinates are never persisted.
    if (payload.address) await ctx.nominatimCacheSet(cacheKey, { address: payload.address, provider: payload.provider });
    return json(request, 200, { ...payload, cached: false, attribution: '© OpenStreetMap contributors', fallback: payload.address ? null : 'manual' });
  }
  if (method === 'POST' && pathname === '/api/auth/refresh') {
    await rateLimit(ctx, request, 'refresh');
    if (String(request.headers.get('sec-fetch-site') || '') === 'cross-site') {
      throw httpError(403, 'مصدر الطلب غير مسموح', 'origin_not_allowed');
    }
    // Browsers refresh from the HttpOnly cookie only (Node parity).
    const presented = String((nativeTokenClient(request) ? body.refreshToken : null) || refreshCookieValue(request) || '');
    if (!presented) throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
    const hash = await sha256Hex(presented);
    const session = await ctx.db.one('SELECT * FROM sessions WHERE refresh_hash=?', hash);
    if (!session) {
      const reused = await ctx.db.one('SELECT * FROM sessions WHERE prev_refresh_hash=?', hash);
      if (reused) {
        if (Date.now() - Date.parse(reused.last_seen_at || reused.created_at) <= REFRESH_REUSE_GRACE_MS) {
          throw httpError(409, 'جاري تحديث الجلسة، حاول مرة أخرى', 'session_rotation_conflict');
        }
        // Theft signal: revoke only this device session, never all sessions.
        await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', reused.token_hash);
        await ctx.audit(reused.user_id, 'user', reused.user_id, 'refresh_reuse_detected', { session: reused.token_hash.slice(0, 16) });
      }
      throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_revoked');
    }
    if (Date.parse(session.refresh_expires_at || session.created_at) <= Date.now()
      || Date.parse(session.created_at) + SESSION_ABSOLUTE_MS <= Date.now()
      || Date.now() - Date.parse(session.last_seen_at || session.created_at) > SESSION_IDLE_MS) {
      await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      throw httpError(401, 'انتهت الجلسة، سجّل الدخول مرة أخرى', 'session_expired');
    }
    let account = await ctx.db.one('SELECT * FROM users WHERE id=?', session.user_id);
    await ctx.reactivateIfBanExpired(account);
    if (!account || account.status !== 'active' || account.deleted_at || account.closed_at) {
      await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      throw httpError(403, 'الحساب موقوف أو مغلق', 'account_banned');
    }
    account = await ctx.pruneExpiredRoleGrants(account);
    const authed = withEffectiveRole(account, session.active_role);
    const issued = await ctx.rotateSession(authed, session);
    return json(request, 200,
      authPayload(request, await ctx.publicUser(authed), issued.token, issued.refreshToken,
        authed.role === 'captain' ? await ctx.pointState(authed.id) : null),
      { 'Set-Cookie': [sessionCookie(request, issued.token), refreshCookie(request, issued.refreshToken)] });
  }
  if (pathname === '/api/me/sessions' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const rows = await ctx.db.all('SELECT * FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC', user.id);
    return json(request, 200, { sessions: rows.map((s) => ({ id: s.session_id || s.token_hash.slice(0, 16),
      deviceLabel: s.device_label || 'جهاز', activeRole: s.active_role, createdAt: s.created_at,
      lastSeenAt: s.last_seen_at, expiresAt: s.expires_at, refreshExpiresAt: s.refresh_expires_at,
      current: s.token_hash === currentHash })) });
  }
  if (pathname === '/api/me/sessions/revoke-others' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const currentHash = await sha256Hex(sessionToken(request) || '');
    const changed = await ctx.db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, currentHash);
    await ctx.audit(user.id, 'user', user.id, 'sessions_revoked_others', { count: changesOf(changed) });
    return json(request, 200, { ok: true, revoked: changesOf(changed) });
  }
  if (pathname === '/api/me/sessions/revoke-all' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const changed = await ctx.db.run('DELETE FROM sessions WHERE user_id=?', user.id);
    await ctx.audit(user.id, 'user', user.id, 'sessions_revoked_all', { count: changesOf(changed) });
    return json(request, 200, { ok: true, revoked: changesOf(changed) },
      { 'Set-Cookie': clearSessionCookies(request) });
  }
  const ownSession = pathname.match(/^\/api\/me\/sessions\/([a-f0-9]{16}(?:[a-f0-9]{16})?)$/);
  if (ownSession && method === 'DELETE') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const rows = await ctx.db.all('SELECT * FROM sessions WHERE user_id=?', user.id);
    // Stable session_id survives rotation; legacy token prefix accepted.
    const target = rows.find((s) => s.session_id === ownSession[1] || s.token_hash.startsWith(ownSession[1]));
    if (!target) throw httpError(404, 'الجلسة غير موجودة');
    await ctx.db.run('DELETE FROM sessions WHERE token_hash=?', target.token_hash);
    await ctx.audit(user.id, 'user', user.id, 'session_revoked', { session: ownSession[1] });
    return json(request, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/support/appeal') {
    const identifier = latinDigits(body.identifier || '').trim();
    await rateLimit(ctx, request, 'ban-appeal', (await sha256Hex(normalizeLoginIdentity(identifier))).slice(0, 24));
    await rateLimit(ctx, request, 'ban-appeal-network', '');
    const text = supportText(body.body || body.message, { min: 5 });
    if (!identifier) throw httpError(422, 'اكتب بريدك أو رقمك وسبب الاعتراض');
    const appealVariants = accountPhoneVariants(identifier);
    const target = appealVariants.length
      ? await ctx.db.one(
          `SELECT * FROM users WHERE email=? OR phone IN (${appealVariants.map(() => '?').join(',')})`,
          identifier.toLowerCase(), ...appealVariants)
      : await ctx.db.one('SELECT * FROM users WHERE email=?', identifier.toLowerCase());
    let proofMethod = null;
    if (user && target && user.id === target.id) proofMethod = 'session';
    else if (body.password) {
      const ok = target ? await verifyPassword(body.password, target.password_hash)
        : await verifyPassword(body.password, `pbkdf2-sha256:100000:${'0'.repeat(32)}:${'0'.repeat(64)}`);
      if (ok && target) proofMethod = 'password';
    } else if (body.idToken) {
      try {
        const identity = await verifyFirebaseGoogleIdToken(body.idToken, {
          projectId: env.FIREBASE_PROJECT_ID || 'captain-ingobia',
          jwks: env.FIREBASE_JWKS || null,
          fetchImpl: env.FIREBASE_JWKS_FETCH || undefined,
        });
        const linked = await ctx.db.one(
          'SELECT * FROM auth_identities WHERE provider=? AND subject=?', 'google', identity.subject);
        if (target && linked && linked.user_id === target.id) proofMethod = 'google';
      } catch { /* generic proof failure below */ }
    }
    if (!proofMethod) throw httpError(401, 'أثبت ملكية الحساب بكلمة المرور أو حساب Google المرتبط عشان تقدم الاعتراض', 'appeal_proof_required');
    let duplicatePrevented = false;
    if (target && ['suspended','closed'].includes(target.status)) {
      const openAppeal = await ctx.db.one(`SELECT id FROM support_threads WHERE user_id=? AND category='appeal'
        AND status IN ('open','pending','assigned','waiting_customer','waiting_staff') LIMIT 1`, target.id);
      if (openAppeal) duplicatePrevented = true;
      else {
        const threadId = newId('sup'); const stamp = nowIso();
        const guard = { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=?)', params: [threadId] };
        const results = await ctx.db.batch([
          [`INSERT INTO support_threads(id,user_id,subject,category,status,sla_due_at,last_message_at,staff_unread,created_at,updated_at)
            SELECT ?,?,'اعتراض على إيقاف الحساب','appeal','open',?,?,?,?,?
            WHERE NOT EXISTS (SELECT 1 FROM support_threads WHERE user_id=? AND category='appeal'
              AND status IN ('open','pending','assigned','waiting_customer','waiting_staff'))`,
            [threadId, target.id, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, 1, stamp, stamp, target.id]],
          [`INSERT INTO support_messages SELECT ?,?,?,?,?,?,? WHERE ${guard.sql}`,
            [newId('msg'), threadId, target.id, baseRole(target), text, 0, stamp, threadId]],
          ctx.supportEventStatement(threadId, { id: target.id, role: baseRole(target) }, 'created',
            { toStatus: 'open', metadata: { category: 'appeal', proofMethod }, at: stamp }, guard),
          ctx.auditStatement(target.id, 'support_thread', threadId, 'ban_appeal_created',
            { banUntil: target.ban_until || null, proofMethod }, guard),
        ]);
        duplicatePrevented = !changesOf(results?.[0]);
      }
    }
    return json(request, 200, { ok: true, duplicatePrevented, message: 'لو الحساب موقوف، الاعتراض وصل لفريق الدعم للمراجعة.' });
  }
  if (pathname === '/api/support/threads' && method === 'GET') {
    ctx.requireRole(SWITCHABLE_ROLES);
    const staff = PRIVILEGED_ROLES.includes(user.role) && await ctx.hasCap('support.view');
    const { limit } = pageParams(url, { arity: null });
    // Stable snapshot keyset (Node parity): cursor carries the first
    // page's snapshot instant; later pages only see threads created/
    // updated at or before it. Legacy 3-part cursors still accepted.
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
    // Ordinary support: three indexed branches + UNION instead of an
    // index-defeating OR (assigned / user / priority indexes).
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
    const rows = await ctx.db.all(`SELECT page.*,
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
    return json(request, 200, { threads: await Promise.all(page.map((t) => ctx.supportThreadView(t, user))),
      pagination, nextCursor: pagination.nextCursor, hasMore: pagination.hasMore,
      cannedReplies: staff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
  }
  if (pathname === '/api/support/threads' && method === 'POST') {
    ctx.requireRole(SWITCHABLE_ROLES);
    await rateLimit(ctx, request, 'support-chat', user.id);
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
      await ctx.requireCap('support.contact');
      const target = await ctx.db.one('SELECT * FROM users WHERE id=? AND deleted_at IS NULL', body.userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      if (user.role === 'support' && ctx.privilegedRolesOf(target).length)
        throw httpError(403, 'خدمة العملاء تتواصل مع العملاء والكباتن فقط', 'support_contact_privileged_forbidden');
      ownerId = body.userId; proactive = true;
    }
    const orderId = body.orderId || null;
    if (orderId) { const o = await ctx.getOrder(orderId); if (![o.customer_id, o.captain_id].includes(ownerId)) throw httpError(403, 'الطلب ده مش مرتبط بصاحب المحادثة'); }
    const threadId = newId('sup'); const stamp = nowIso();
    const statements = [
      [`INSERT INTO support_threads(id,user_id,order_id,subject,category,status,assigned_to,sla_due_at,last_message_at,user_unread,staff_unread,created_at,updated_at)
        VALUES(?,?,?,?,?,'open',?,?,?,?,?,?,?)`, [threadId, ownerId, orderId, subject, category,
        proactive ? user.id : null, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, proactive ? 1 : 0, proactive ? 0 : 1, stamp, stamp]],
      ['INSERT INTO support_messages VALUES(?,?,?,?,?,?,?)', [newId('msg'), threadId, user.id, user.role, text, 0, stamp]],
      ctx.supportEventStatement(threadId, user, 'created', { toStatus: 'open', assigneeId: proactive ? user.id : null, metadata: { orderId, proactive }, at: stamp }),
      ...(proactive ? [ctx.supportEventStatement(threadId, user, 'assigned', { toStatus: 'open', assigneeId: user.id, metadata: { proactive: true }, at: stamp })] : []),
      ctx.auditStatement(user.id, 'support_thread', threadId, 'created', { orderId, proactive, ownerId, actorRole: user.role }),
    ];
    if (proactive) {
      statements.push(...await ctx.notifyStatements(ownerId, 'رسالة من خدمة العملاء', SUPPORT_NOTIFY_BODY));
    } else {
      const staffRows = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','support','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"support\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.support') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.support')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.support')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1)))) LIMIT 50");
      for (const staffRow of staffRows) {
        if (staffRow.id !== user.id) statements.push(...await ctx.notifyStatements(staffRow.id, 'محادثة دعم جديدة', SUPPORT_NOTIFY_BODY));
      }
    }
    await ctx.db.batch(statements);
    return json(request, 201, { thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
  }
  const supportThreadMatch = pathname.match(/^\/api\/support\/threads\/([^/]+)(?:\/(messages|claim|transfer|status|read|escalate|appeal-decision))?$/);
  if (supportThreadMatch) {
    ctx.requireRole(SWITCHABLE_ROLES);
    const [, threadId, action] = supportThreadMatch;
    const thread = await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId);
    if (!thread) throw httpError(404, 'المحادثة غير موجودة');
    const staff = PRIVILEGED_ROLES.includes(user.role) && await ctx.hasCap('support.view');
    if (!supportCanAccess(user, thread, staff)) throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
    const asStaff = staff && thread.user_id !== user.id;
    if (!action && method === 'GET') {
      // Light polling (Node parity): ?after=<cursor> = only newer messages;
      // default = latest page oldest-first; ?before=<cursor> pages back.
      const msgLimit = pageParams(url, { limitParam: 'messagesLimit', defaultLimit: 100 }).limit;
      const after = decodeCursor(url.searchParams.get('after'), 2);
      const before = decodeCursor(url.searchParams.get('before'), 2);
      // Reading internal notes needs support.notes (Node parity);
      // support.view alone never exposes them, nor does owning it.
      const canViewInternalNotes = asStaff && await ctx.hasCap('support.notes');
      const visibleSql = canViewInternalNotes ? '' : ' AND is_internal=0';
      let rows; let hasOlder = false; let hasNewer = false;
      if (after) {
        rows = await ctx.db.all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}
          AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at ASC, id ASC LIMIT ?`,
          threadId, after[0], after[0], after[1], msgLimit + 1);
        hasNewer = rows.length > msgLimit;
        if (hasNewer) rows = rows.slice(0, msgLimit);
      } else {
        const beforeSql = before ? ' AND (created_at<? OR (created_at=? AND id<?))' : '';
        const beforeParams = before ? [before[0], before[0], before[1]] : [];
        rows = await ctx.db.all(`SELECT * FROM support_messages WHERE thread_id=?${visibleSql}${beforeSql}
          ORDER BY created_at DESC, id DESC LIMIT ?`, threadId, ...beforeParams, msgLimit + 1);
        hasOlder = rows.length > msgLimit;
        rows = rows.slice(0, msgLimit).reverse();
      }
      const messages = rows.map((m) => ({ id: m.id, mine: m.sender_id === user.id, senderRole: m.sender_role, body: m.body, internal: Boolean(m.is_internal), createdAt: m.created_at }));
      const order = thread.order_id ? await ctx.db.one('SELECT * FROM orders WHERE id=?', thread.order_id) : null;
      return json(request, 200, { thread: await ctx.supportThreadView(thread, user), messages,
        messagesPagination: { limit: msgLimit, hasOlder, hasNewer, canViewInternalNotes,
          olderCursor: hasOlder && rows.length ? encodeCursor([rows[0].created_at, rows[0].id]) : null,
          latestCursor: rows.length ? encodeCursor([rows[rows.length - 1].created_at, rows[rows.length - 1].id]) : (url.searchParams.get('after') || null) },
        order: order ? (asStaff ? ctx.supportOrderView(order) : await ctx.orderView(order, user)) : null,
        cannedReplies: asStaff ? ['أهلًا بيك، بنراجع طلبك دلوقتي.', 'محتاجين توضيح أكتر عشان نقدر نساعدك.', 'تم حل المشكلة، لو احتجت حاجة تانية احنا موجودين.'] : [] });
    }
    if (action === 'messages' && method === 'POST') {
      await rateLimit(ctx, request, 'support-chat', user.id);
      const text = supportText(body.body ?? body.message);
      if (body.internal !== undefined && typeof body.internal !== 'boolean')
        throw httpError(422, 'حدد هل الرسالة داخلية أم للعميل', 'support_internal_invalid');
      const internal = body.internal === true;
      if (internal && !(asStaff && await ctx.hasCap('support.notes'))) throw httpError(403, 'الملاحظات الداخلية لفريق الدعم فقط');
      // Closed: public replies never silently reopen; staff must reopen
      // explicitly via status. Internal notes stay allowed after close
      // for the audit trail and never reopen or notify the owner.
      if (!internal && thread.status === 'closed') throw httpError(409, 'المحادثة مغلقة، افتح محادثة جديدة أو اطلب إعادة فتحها', 'support_thread_closed');
      if (asStaff && !internal) await ctx.requireCap('support.reply');
      const stamp = nowIso();
      // Conditional insert re-checks assignment/status inside the same D1
      // batch, so a concurrent transfer/close cannot slip a message in.
      const guard = user.role === 'support' && asStaff
        ? 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND (assigned_to IS NULL OR assigned_to=?))'
        : 'EXISTS (SELECT 1 FROM support_threads WHERE id=?)';
      const guardParams = user.role === 'support' && asStaff ? [threadId, user.id] : [threadId];
      const messageId = newId('msg');
      const statements = [
        [`INSERT INTO support_messages SELECT ?,?,?,?,?,?,? WHERE ${guard}${internal ? '' : " AND EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status<>'closed')"}`,
          [messageId, threadId, user.id, user.role, text, internal ? 1 : 0, stamp, ...guardParams, ...(internal ? [] : [threadId])]],
      ];
      if (asStaff && !internal) {
        statements.push([`UPDATE support_threads SET status='waiting_customer',
          first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?),
          assigned_at=CASE WHEN assigned_to IS NULL THEN ? ELSE assigned_at END,
          user_unread=user_unread+1, last_message_at=?, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
          [stamp, user.id, stamp, stamp, stamp, threadId, messageId]]);
        if (thread.user_id !== user.id) statements.push(...await ctx.notifyStatements(thread.user_id, 'رد من خدمة العملاء', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_messages WHERE id=?)', params: [messageId] }));
      } else if (!asStaff) {
        const reopening = thread.status === 'resolved';
        statements.push([`UPDATE support_threads SET status='waiting_staff', staff_unread=staff_unread+1,
          cycle_no=cycle_no+?, reopened_count=reopened_count+?,
          resolved_at=CASE WHEN ? THEN NULL ELSE resolved_at END,
          sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END,
          last_message_at=?, updated_at=?
          WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
          [reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0,
            new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, stamp, threadId, messageId]]);
        if (thread.assigned_to && thread.assigned_to !== user.id) statements.push(...await ctx.notifyStatements(thread.assigned_to, 'رسالة دعم جديدة', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_messages WHERE id=?)', params: [messageId] }));
      } else {
        statements.push([`UPDATE support_threads SET updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
          [stamp, threadId, messageId]]);
      }
      const msgGuard = { sql: 'EXISTS (SELECT 1 FROM support_messages WHERE id=?)', params: [messageId] };
      const cycleNo = Number(thread.cycle_no || 1) + (!asStaff && !internal && thread.status === 'resolved' ? 1 : 0);
      if (internal) {
        statements.push(ctx.supportEventStatement(threadId, user, 'internal_note', { fromStatus: thread.status, toStatus: thread.status, cycleNo, at: stamp, guard: msgGuard }));
      } else if (asStaff) {
        if (!thread.assigned_to) statements.push(ctx.supportEventStatement(threadId, user, 'assigned', { fromStatus: thread.status, toStatus: 'waiting_customer', assigneeId: user.id, cycleNo, metadata: { via: 'first_reply' }, at: stamp, guard: msgGuard }));
        if (!thread.first_response_at) statements.push(ctx.supportEventStatement(threadId, user, 'first_response', { fromStatus: thread.status, toStatus: 'waiting_customer', assigneeId: user.id, cycleNo, at: stamp, guard: msgGuard }));
        statements.push(ctx.supportEventStatement(threadId, user, 'staff_reply', { fromStatus: thread.status, toStatus: 'waiting_customer', assigneeId: thread.assigned_to || user.id, cycleNo, at: stamp, guard: msgGuard }));
      } else {
        if (thread.status === 'resolved') statements.push(ctx.supportEventStatement(threadId, user, 'reopened', { fromStatus: thread.status, toStatus: 'waiting_staff', assigneeId: thread.assigned_to, cycleNo, metadata: { via: 'customer_reply' }, at: stamp, guard: msgGuard }));
        statements.push(ctx.supportEventStatement(threadId, user, 'customer_reply', { fromStatus: thread.status, toStatus: 'waiting_staff', assigneeId: thread.assigned_to, cycleNo, at: stamp, guard: msgGuard }));
      }
      statements.push([`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM support_messages WHERE id=?)`,
        [newId('aud'), user.id, 'support_thread', threadId, internal ? 'internal_note' : 'message', JSON.stringify({}), stamp, messageId]]);
      const results = await ctx.db.batch(statements);
      if (!changesOf(results?.[0])) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
      return json(request, 201, { ok: true, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
    if (action === 'read' && method === 'POST') {
      if (thread.user_id === user.id) await ctx.db.run('UPDATE support_threads SET user_unread=0 WHERE id=?', threadId);
      else if (asStaff) await ctx.db.run('UPDATE support_threads SET staff_unread=0 WHERE id=?', threadId);
      return json(request, 200, { ok: true });
    }
    if (['escalate','appeal-decision'].includes(action) && method === 'POST') {
      if (!asStaff) throw httpError(403, 'الإجراء ده لفريق الدعم');
      const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
      const barrierParams = user.role === 'support' ? [user.id] : [];
      const stamp = nowIso();
      if (action === 'escalate') {
        await ctx.requireCap('support.escalate');
        const reason = ctx.cleanReason(body);
        if (SUPPORT_TERMINAL_STATUSES.includes(thread.status))
          throw httpError(409, 'المحادثة مقفولة؛ افتحها الأول قبل التصعيد', 'support_thread_closed');
        const recent = await ctx.db.one(`SELECT id FROM support_thread_events WHERE thread_id=? AND actor_id=?
          AND metadata LIKE '%"escalated":true%' AND created_at>=? ORDER BY created_at DESC LIMIT 1`,
          threadId, user.id, new Date(Date.now() - 3600 * 1000).toISOString());
        if (recent) return json(request, 200, { ok: true, duplicatePrevented: true,
          thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
        const guard = { sql: "EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status='waiting_staff' AND updated_at=?)", params: [threadId, stamp] };
        const statements = [[`UPDATE support_threads SET status='waiting_staff', staff_unread=staff_unread+1, updated_at=?
          WHERE id=?${barrier} AND status NOT IN ('resolved','closed')`, [stamp, threadId, ...barrierParams]],
          ctx.supportEventStatement(threadId, user, 'status_changed', { fromStatus: thread.status, toStatus: 'waiting_staff',
            assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { escalated: true, reason }, at: stamp, guard }),
          ctx.auditStatement(user.id, 'support_thread', threadId, 'support_escalated', { reason }, guard)];
        for (const mgr of await ctx.db.all("SELECT id FROM users WHERE status='active' AND role IN ('admin','developer') AND id<>? LIMIT 50", user.id))
          statements.push(...await ctx.notifyStatements(mgr.id, 'تصعيد محادثة دعم', reason, null, guard));
        const results = await ctx.db.batch(statements);
        if (!changesOf(results?.[0])) throw httpError(409, 'المحادثة اتغيرت، حدّث الصفحة وحاول تاني', 'support_thread_changed');
        return json(request, 200, { ok: true, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
      }
      await ctx.requireCap('support.manage'); await ctx.requireCap('users.ban');
      if (thread.category !== 'appeal') throw httpError(422, 'المحادثة دي مش اعتراض على حظر', 'not_an_appeal');
      if (SUPPORT_TERMINAL_STATUSES.includes(thread.status))
        throw httpError(409, 'الاعتراض ده اتقرر بالفعل', 'appeal_already_decided');
      const decision = String(body.decision || '');
      if (!['lifted','kept'].includes(decision)) throw httpError(422, 'اختر قرار الاعتراض: رفع الحظر أو استمراره', 'appeal_decision_required');
      const reason = ctx.cleanReason(body);
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', thread.user_id);
      if (!target || target.deleted_at) throw httpError(409, 'الحساب غير متاح للقرار', 'account_not_reactivatable');
      await ctx.assertUserDisciplineAllowed(user, target, 'activate', body);
      const text = decision === 'lifted'
        ? `تم قبول اعتراضك ورفع الحظر عن حسابك. السبب: ${reason}`
        : `تمت مراجعة اعتراضك والحظر مستمر. السبب: ${reason}`;
      const guard = { sql: "EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status='resolved' AND updated_at=?)", params: [threadId, stamp] };
      const statements = [];
      if (decision === 'lifted') statements.push([`UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL
        WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status NOT IN ('resolved','closed'))`, [target.id, threadId]]);
      statements.push([`UPDATE support_threads SET status='resolved', resolved_at=?, user_unread=user_unread+1,
        first_response_at=COALESCE(first_response_at,?), last_message_at=?, updated_at=?
        WHERE id=?${barrier} AND status NOT IN ('resolved','closed')`,
        [stamp, stamp, stamp, stamp, threadId, ...barrierParams]]);
      const threadUpdateIndex = statements.length - 1;
      statements.push([`INSERT INTO support_messages SELECT ?,?,?,?,?,?,? WHERE ${guard.sql}`,
        [newId('msg'), threadId, user.id, user.role, text, 0, stamp, ...guard.params]]);
      if (!thread.first_response_at) statements.push(ctx.supportEventStatement(threadId, user, 'first_response',
        { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, at: stamp, guard }));
      statements.push(ctx.supportEventStatement(threadId, user, 'staff_reply',
        { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { appealDecision: decision }, at: stamp, guard }));
      statements.push(ctx.supportEventStatement(threadId, user, 'resolved',
        { fromStatus: thread.status, toStatus: 'resolved', assigneeId: thread.assigned_to, cycleNo: thread.cycle_no, metadata: { appealDecision: decision, reason, targetUserId: target.id }, at: stamp, guard }));
      statements.push(...await ctx.notifyStatements(target.id, decision === 'lifted' ? 'تم رفع الحظر عن حسابك' : 'قرار مراجعة الاعتراض', reason, null, guard));
      statements.push(ctx.auditStatement(user.id, 'support_thread', threadId, 'ban_appeal_decided', { decision, reason, targetUserId: target.id }, guard));
      const results = await ctx.db.batch(statements);
      if (!changesOf(results?.[threadUpdateIndex])) throw httpError(409, 'الاعتراض ده اتقرر بالفعل', 'appeal_already_decided');
      return json(request, 200, { ok: true, decision, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
    if (['claim','transfer','status'].includes(action) && method === 'POST') {
      if (!asStaff) throw httpError(403, 'الإجراء ده لفريق الدعم');
      const stamp = nowIso();
      const barrier = user.role === 'support' ? ' AND (assigned_to IS NULL OR assigned_to=?)' : '';
      const barrierParams = user.role === 'support' ? [user.id] : [];
      let statements;
      if (action === 'claim') {
        await ctx.requireCap('support.assign');
        const reopening = SUPPORT_TERMINAL_STATUSES.includes(thread.status);
        const nextStatus = reopening || ['open', 'pending', 'waiting_staff'].includes(thread.status) ? 'assigned' : thread.status;
        const nextCycle = Number(thread.cycle_no || 1) + (reopening ? 1 : 0);
        statements = [[`UPDATE support_threads SET assigned_to=?, assigned_at=?, status=?, cycle_no=cycle_no+?,
          reopened_count=reopened_count+?, resolved_at=CASE WHEN ? THEN NULL ELSE resolved_at END,
          closed_at=CASE WHEN ? THEN NULL ELSE closed_at END,
          sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END, updated_at=? WHERE id=?${barrier}`,
          [user.id, stamp, nextStatus, reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0,
            reopening ? 1 : 0, reopening ? 1 : 0, new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
            stamp, threadId, ...barrierParams]],
          ...(reopening ? [ctx.supportEventStatement(threadId, user, 'reopened', { fromStatus: thread.status, toStatus: nextStatus, assigneeId: user.id, cycleNo: nextCycle, metadata: { via: 'claim' }, at: stamp, guard: { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', params: [threadId, user.id] } })] : []),
          ctx.supportEventStatement(threadId, user, 'claimed', { fromStatus: thread.status, toStatus: nextStatus, assigneeId: user.id, cycleNo: nextCycle, at: stamp, guard: { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', params: [threadId, user.id] } })];
      } else if (action === 'transfer') {
        await ctx.requireCap('support.assign');
        const assignee = await ctx.db.one("SELECT * FROM users WHERE id=? AND status='active'", String(body.assigneeId || ''));
        if (!assignee || !(PRIVILEGED_ROLES.includes(baseRole(assignee)) || grantedRoles(assignee).some((r) => PRIVILEGED_ROLES.includes(r)))) throw httpError(422, 'اختر عضو فريق صحيح');
        statements = [[`UPDATE support_threads SET assigned_to=?, assigned_at=?, updated_at=? WHERE id=?${barrier}`,
          [assignee.id, stamp, stamp, threadId, ...barrierParams]],
          ...await ctx.notifyStatements(assignee.id, 'اتحولت ليك محادثة دعم', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', params: [threadId, assignee.id] }),
          ctx.supportEventStatement(threadId, user, 'transferred', { fromStatus: thread.status, toStatus: thread.status, assigneeId: assignee.id, cycleNo: thread.cycle_no, metadata: { fromAssigneeId: thread.assigned_to || null }, at: stamp, guard: { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', params: [threadId, assignee.id] } })];
      } else {
        await ctx.requireCap('support.manage');
        const status = String(body.status || '');
        if (!SUPPORT_STATUSES.includes(status)) throw httpError(422, 'حالة المحادثة غير صحيحة');
        if (thread.category === 'appeal' && SUPPORT_TERMINAL_STATUSES.includes(status))
          throw httpError(409, 'اعتراض الحظر لازم يتقفل بقرار: رفع الحظر أو استمراره مع السبب', 'appeal_decision_required');
        const reopening = SUPPORT_TERMINAL_STATUSES.includes(thread.status) && !SUPPORT_TERMINAL_STATUSES.includes(status);
        const nextCycle = Number(thread.cycle_no || 1) + (reopening ? 1 : 0);
        const eventType = reopening ? 'reopened' : status === 'resolved' ? 'resolved' : status === 'closed' ? 'closed' : 'status_changed';
        statements = [[`UPDATE support_threads SET status=?,
          closed_at=CASE WHEN ?='closed' THEN ? WHEN ? THEN NULL ELSE closed_at END,
          resolved_at=CASE WHEN ?='resolved' THEN ? WHEN ? THEN NULL ELSE resolved_at END,
          cycle_no=cycle_no+?, reopened_count=reopened_count+?,
          sla_due_at=CASE WHEN ? THEN ? ELSE sla_due_at END, updated_at=? WHERE id=?${barrier}`,
          [status, status, stamp, reopening ? 1 : 0, status, stamp, reopening ? 1 : 0,
            reopening ? 1 : 0, reopening ? 1 : 0, reopening ? 1 : 0,
            new Date(Date.now() + 24 * 3600 * 1000).toISOString(), stamp, threadId, ...barrierParams]],
          ctx.supportEventStatement(threadId, user, eventType, { fromStatus: thread.status, toStatus: status, assigneeId: thread.assigned_to, cycleNo: nextCycle, at: stamp, guard: { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status=?)', params: [threadId, status] } })];
        if (thread.user_id !== user.id) statements.push(...await ctx.notifyStatements(thread.user_id, status === 'closed' ? 'اتقفلت محادثة الدعم' : status === 'resolved' ? 'اتحلت مشكلتك في خدمة العملاء' : 'اتفتحت محادثة الدعم تاني', SUPPORT_NOTIFY_BODY, null, { sql: 'EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status=?)', params: [threadId, status] }));
      }
      const auditGuard = action === 'claim' ? ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', [threadId, user.id]]
        : action === 'transfer' ? ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND assigned_to=?)', [threadId, String(body.assigneeId || '')]]
        : ['EXISTS (SELECT 1 FROM support_threads WHERE id=? AND status=?)', [threadId, String(body.status || '')]];
      statements.push([`INSERT INTO audit_log SELECT ?,?,?,?,?,?,? WHERE ${auditGuard[0]}`,
        [newId('aud'), user.id, 'support_thread', threadId, action, JSON.stringify(sanitizeMetadata({ status: body.status || null, assigneeId: body.assigneeId || null })), stamp, ...auditGuard[1]]]);
      const results = await ctx.db.batch(statements);
      if (!changesOf(results?.[0])) throw httpError(409, 'المحادثة اتسندت لزميل تاني', 'support_thread_assigned');
      return json(request, 200, { ok: true, thread: await ctx.supportThreadView(await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId), user) });
    }
  }
  // ---- Team task sessions + metrics (Node parity) ----
  if (pathname === '/api/admin/power/team-metrics' && method === 'GET') {
    await ctx.requireCap('team.metrics.view');
    await rateLimit(ctx, request, 'admin', user.id);
    const days = [7, 30, 90].includes(Number(url.searchParams.get('days')))
      ? Number(url.searchParams.get('days')) : 30;
    return json(request, 200, { metrics: await ctx.teamMetricsFor(user, days) });
  }
  if (pathname === '/api/team/tasks' && method === 'GET') {
    await ctx.requireCap('team.tasks.use');
    const manage = await ctx.hasCap('team.tasks.manage');
    const rows = manage
      ? await ctx.db.all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          ORDER BY CASE s.status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, s.updated_at DESC LIMIT 201`)
      : await ctx.db.all(`SELECT s.*, u.name user_name FROM team_task_sessions s LEFT JOIN users u ON u.id=s.user_id
          WHERE s.user_id=? ORDER BY CASE s.status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, s.updated_at DESC LIMIT 201`, user.id);
    return json(request, 200, { tasks: rows.slice(0, 200).map((r) => ctx.teamTaskView(r)),
      truncated: rows.length > 200, canManage: manage });
  }
  if (pathname === '/api/team/tasks' && method === 'POST') {
    await ctx.requireCap('team.tasks.use');
    await rateLimit(ctx, request, 'admin', user.id);
    const title = String(body.title || '').trim().slice(0, 120);
    if (title.length < 3) throw httpError(422, 'اكتب اسم المهمة', 'team_task_title_required');
    const category = TEAM_TASK_CATEGORIES.includes(body.category) ? body.category : 'support';
    const threadId = body.threadId ? String(body.threadId) : null;
    const orderId = body.orderId ? String(body.orderId) : null;
    if (threadId) {
      const thread = await ctx.db.one('SELECT * FROM support_threads WHERE id=?', threadId);
      if (!thread) throw httpError(404, 'محادثة الدعم غير موجودة');
      const staff = PRIVILEGED_ROLES.includes(user.role) && await ctx.hasCap('support.view');
      if (!supportCanAccess(user, thread, staff) || thread.user_id === user.id)
        throw httpError(403, 'المحادثة دي مش متاحة لحسابك', 'support_thread_forbidden');
    }
    if (orderId) {
      if (!(await ctx.hasCap('orders.view')) && !(await ctx.hasCap('orders.view_limited')))
        throw httpError(403, 'ربط مهمة بطلب يحتاج صلاحية عرض الطلبات', 'team_task_order_forbidden');
      if (!(await ctx.db.one('SELECT id FROM orders WHERE id=?', orderId)))
        throw httpError(404, 'الطلب غير موجود', 'order_not_found');
    }
    const idempotencyKey = String(body.idempotencyKey || '').trim().slice(0, 120) || null;
    if (idempotencyKey) {
      const existing = await ctx.db.one('SELECT * FROM team_task_sessions WHERE user_id=? AND idempotency_key=?', user.id, idempotencyKey);
      if (existing) return json(request, 200, { task: ctx.teamTaskView(existing), duplicatePrevented: true });
    }
    if (await ctx.db.one("SELECT id FROM team_task_sessions WHERE user_id=? AND status='running'", user.id))
      throw httpError(409, 'عندك مهمة شغالة بالفعل؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
    const taskId = newId('task'); const stamp = nowIso();
    try {
      await ctx.db.batch([
        [`INSERT INTO team_task_sessions(id,user_id,title,category,thread_id,order_id,status,started_at,last_resumed_at,accumulated_seconds,note,idempotency_key,created_at,updated_at)
          VALUES(?,?,?,?,?,?,'running',?,?,0,?,?,?,?)`, [taskId, user.id, title, category, threadId, orderId,
          stamp, stamp, String(body.note || '').trim().slice(0, 500) || null, idempotencyKey, stamp, stamp]],
        ctx.auditStatement(user.id, 'team_task', taskId, 'started', { title, category, threadId, orderId }),
      ]);
    } catch (error) {
      if (String(error?.message || '').includes('idx_team_tasks_one_running'))
        throw httpError(409, 'عندك مهمة شغالة بالفعل؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
      throw error;
    }
    return json(request, 201, { task: ctx.teamTaskView(await ctx.db.one('SELECT * FROM team_task_sessions WHERE id=?', taskId)) });
  }
  const teamTaskMatch = pathname.match(/^\/api\/team\/tasks\/([^/]+)\/(pause|resume|close)$/);
  if (teamTaskMatch && method === 'POST') {
    await ctx.requireCap('team.tasks.use');
    await rateLimit(ctx, request, 'admin', user.id);
    const [, taskId, action] = teamTaskMatch;
    const manage = await ctx.hasCap('team.tasks.manage');
    const task = await ctx.db.one('SELECT * FROM team_task_sessions WHERE id=?', taskId);
    if (!task) throw httpError(404, 'جلسة المهمة غير موجودة');
    if (task.user_id !== user.id && !manage)
      throw httpError(403, 'جلسة المهمة دي مش بتاعتك', 'team_task_forbidden');
    if (task.status === 'closed')
      throw httpError(409, 'جلسة المهمة مقفولة بالفعل', 'team_task_closed');
    const stamp = nowIso();
    const segment = task.status === 'running' && task.last_resumed_at
      ? Math.max(0, Math.floor((Date.parse(stamp) - Date.parse(task.last_resumed_at)) / 1000)) : 0;
    let update;
    if (action === 'pause') {
      if (task.status !== 'running') throw httpError(409, 'المهمة مش شغالة دلوقتي', 'team_task_not_running');
      update = [`UPDATE team_task_sessions SET status='paused', accumulated_seconds=accumulated_seconds+?,
        paused_at=?, last_resumed_at=NULL, updated_at=? WHERE id=? AND status='running'`, [segment, stamp, stamp, taskId]];
    } else if (action === 'resume') {
      if (task.status !== 'paused') throw httpError(409, 'المهمة مش موقوفة دلوقتي', 'team_task_not_paused');
      if (await ctx.db.one("SELECT id FROM team_task_sessions WHERE user_id=? AND status='running' AND id<>?", task.user_id, taskId))
        throw httpError(409, 'عندك مهمة تانية شغالة؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
      update = [`UPDATE team_task_sessions SET status='running', last_resumed_at=?, paused_at=NULL, updated_at=?
        WHERE id=? AND status='paused'`, [stamp, stamp, taskId]];
    } else {
      update = [`UPDATE team_task_sessions SET status='closed', accumulated_seconds=accumulated_seconds+?,
        closed_at=?, closed_by=?, last_resumed_at=NULL, note=COALESCE(?,note), updated_at=?
        WHERE id=? AND status<>'closed'`, [segment, stamp, user.id,
        String(body.note || '').trim().slice(0, 500) || null, stamp, taskId]];
    }
    let results;
    try {
      results = await ctx.db.batch([update,
        ctx.auditStatement(user.id, 'team_task', taskId,
          action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'closed',
          { ownerId: task.user_id, managed: task.user_id !== user.id },
          { sql: 'EXISTS (SELECT 1 FROM team_task_sessions WHERE id=? AND updated_at=?)', params: [taskId, stamp] })]);
    } catch (error) {
      if (String(error?.message || '').includes('idx_team_tasks_one_running'))
        throw httpError(409, 'عندك مهمة تانية شغالة؛ أوقفها أو اقفلها الأول', 'team_task_already_running');
      throw error;
    }
    if (!changesOf(results?.[0])) throw httpError(409, 'جلسة المهمة اتغيرت، حدّث الصفحة وحاول تاني', 'team_task_changed');
    return json(request, 200, { task: ctx.teamTaskView(await ctx.db.one('SELECT * FROM team_task_sessions WHERE id=?', taskId)) });
  }
  if (pathname.startsWith('/api/admin/power/')) {
    ctx.requireRole(PRIVILEGED_ROLES);
    await rateLimit(ctx, request, 'admin', user.id);
    if (method === 'GET' && pathname === '/api/admin/power/overview') {
      await ctx.requireCap('dashboard.view');
      const section = url.searchParams.get('section');
      const POWER_SECTION_SLICES = {
        overview: ['support', 'audit'],
        users: ['users'], orders: ['users'], support: ['users', 'support'],
        capabilities: ['capabilities', 'grants', 'users'],
        accounting: ['users'], exemptions: ['users', 'feeExemptions'],
      };
      if (section && !POWER_SECTION_SLICES[section]) throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
      const want = (slice) => !section || POWER_SECTION_SLICES[section].includes(slice);
      const caps = await ctx.capabilitiesFor(user);
      const canUsers = want('users') && (caps.includes('users.view') || caps.includes('users.view_limited'));
      const powerUsersParams = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
      // Server-side user search: see Node twin. Phone/email searchable
      // only with full users.view, never for the masked limited view.
      const usersQuery = String(url.searchParams.get('usersQuery') || '').trim();
      const usersRole = String(url.searchParams.get('usersRole') || '').trim();
      if (usersRole && !SWITCHABLE_ROLES.includes(usersRole))
        throw httpError(422, 'دور البحث غير صحيح', 'invalid_users_role');
      const userWords = normalizeArabicSearch(usersQuery).split(' ').filter(Boolean);
      if (usersQuery.length > 100 || userWords.length > 6)
        throw httpError(422, 'البحث طويل؛ اكتب لحد 6 كلمات', 'search_query_too_long');
      const userRoleLabelSql = `CASE u.role WHEN 'customer' THEN 'عميل راكب' WHEN 'captain' THEN 'كابتن'
        WHEN 'admin' THEN 'مدير اداره' WHEN 'support' THEN 'خدمه عملاء دعم' WHEN 'developer' THEN 'مطور' ELSE '' END`;
      const userStatusLabelSql = `CASE u.status WHEN 'active' THEN 'نشط' WHEN 'suspended' THEN 'موقوف'
        WHEN 'banned' THEN 'محظور' WHEN 'closed' THEN 'مغلق' WHEN 'disabled' THEN 'معطل' ELSE '' END`;
      const userSearchColumns = ['u.name', 'u.id',
        ...(caps.includes('users.view') ? ['u.phone', 'u.email'] : [])]
        .map((column) => arabicSearchSql(column));
      userSearchColumns.push(userRoleLabelSql, userStatusLabelSql,
        arabicSearchSql('u.granted_roles'));
      const userSearchSql = userWords.map(() =>
        ` AND (${userSearchColumns.map((column) => `${column} LIKE ?`).join(' OR ')})`).join('');
      const userSearchParams = userWords.flatMap((word) =>
        userSearchColumns.map(() => `%${word}%`));
      const userRoleSql = usersRole
        ? ` AND (u.role=? OR u.active_role=? OR u.granted_roles LIKE ?)` : '';
      const userRoleParams = usersRole ? [usersRole, usersRole, `%"${usersRole}"%`] : [];
      const usersTotal = canUsers ? Number((await ctx.db.one(`SELECT COUNT(*) c FROM users u
        WHERE 1=1${userRoleSql}${userSearchSql}`, ...userRoleParams, ...userSearchParams))?.c || 0) : 0;
      const powerUsersPage = pageSlice(canUsers ? await ctx.db.all(`SELECT u.* FROM users u
        WHERE 1=1${userRoleSql}${userSearchSql}
        ${powerUsersParams.cursor ? 'AND (u.created_at<? OR (u.created_at=? AND u.id<?))' : ''}
        ORDER BY u.created_at DESC, u.id DESC LIMIT ?`,
        ...userRoleParams, ...userSearchParams,
        ...(powerUsersParams.cursor ? [powerUsersParams.cursor[0], powerUsersParams.cursor[0], powerUsersParams.cursor[1]] : []),
        powerUsersParams.limit + 1) : [], powerUsersParams.limit, (u) => [u.created_at, u.id]);
      if (canUsers) powerUsersPage.pagination = { ...powerUsersPage.pagination,
        total: usersTotal, query: usersQuery, role: usersRole || null };
      const userRows = powerUsersPage.page;
      const payload = { section: section || 'all', myCapabilities: caps };
      if (user.role === 'developer' && caps.includes('system.manage')) payload.incidentSwitches = await ctx.incidentSwitches();
      if (want('capabilities')) payload.capabilities = CAPABILITY_CATALOG.map(([key, label, group]) => ({ key, label, group }));
      if (want('grants')) payload.grants = caps.includes('capabilities.manage')
        ? await ctx.db.all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') : [];
      if (want('users')) {
        payload.users = canUsers
          ? await Promise.all(userRows.map((u) => ctx.actorUserView(user, u, { list: true }))) : [];
        payload.pagination = { users: canUsers ? powerUsersPage.pagination : null };
      }
      if (!section) {
        payload.accounting = caps.includes('accounting.view')
          ? await ctx.accountingSummary(url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('userId')) : null;
        payload.ledger = caps.includes('accounting.view') ? await ctx.db.all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 200') : [];
        const settingsView = caps.includes('settings.view')
          ? generalSettingsView(await ctx.db.all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"))
          : { settings: [], hiddenCount: 0 };
        payload.settings = settingsView.settings;
        payload.settingsHiddenCount = settingsView.hiddenCount;
      }
      if (want('feeExemptions')) payload.feeExemptions = caps.includes('fees.view') || caps.includes('fees.exempt')
        ? await ctx.db.all('SELECT * FROM fee_exemptions ORDER BY created_at DESC LIMIT 200') : [];
      if (want('support')) {
        payload.support = await ctx.db.one(`SELECT
          COALESCE(SUM(status='open'),0) open, COALESCE(SUM(status='pending'),0) pending,
          COALESCE(SUM(assigned_to IS NULL AND status<>'closed'),0) unassigned FROM support_threads`);
      }
      if (want('audit')) payload.audit = caps.includes('audit.view') ? await ctx.db.all('SELECT * FROM audit_log ORDER BY created_at DESC,id DESC LIMIT 12') : [];
      return json(request, 200, payload);
    }
    if (method === 'POST' && pathname === '/api/admin/power/capabilities') {
      await ctx.requireCap('capabilities.manage');
      const subjectType = String(body.subjectType || ''); const subjectId = String(body.subjectId || '');
      const capability = String(body.capability || ''); const action = String(body.action || 'grant');
      const reason = ctx.cleanReason(body);
      if (!['role','user'].includes(subjectType) || !CAPABILITY_KEYS.includes(capability) || !['grant','revoke','deny'].includes(action)) throw httpError(422, 'بيانات الصلاحية غير صحيحة');
      if (subjectType === 'role' && !PRIVILEGED_ROLES.includes(subjectId)) throw httpError(422, 'الدور غير صحيح');
      const subjectUser = subjectType === 'user' ? await ctx.db.one('SELECT * FROM users WHERE id=?', subjectId) : null;
      if (subjectType === 'user' && !subjectUser) throw httpError(404, 'المستخدم غير موجود');
      if (action === 'grant' && capability.startsWith('coupons.') && ((subjectType === 'role' && subjectId === 'support')
        || (subjectUser && [baseRole(subjectUser), ...grantedRoles(subjectUser)].includes('support')
          && ![baseRole(subjectUser), ...grantedRoles(subjectUser)].some((role) => ['admin','developer'].includes(role))))) {
        throw httpError(403, 'الكوبونات للمطور والمدير فقط', 'coupon_support_forbidden');
      }
      if (user.role !== 'developer' && !(await ctx.hasCap(capability))) throw httpError(403, 'لا يمكنك منح صلاحية لا تملكها');
      if (action === 'grant' && user.role !== 'developer') {
        const ownRoles = new Set([user.role, baseRole(user), ...grantedRoles(user)]);
        if (capability === 'capabilities.manage' || (subjectType === 'user' && subjectId === user.id)
          || (subjectType === 'role' && ownRoles.has(subjectId))) {
          throw httpError(403, 'لا يمكنك منح نفسك أو دورك صلاحيات، ومنح إدارة الصلاحيات للمطور فقط', 'capability_self_grant_forbidden');
        }
      }
      let effectiveAction = action;
      const existingGrant = await ctx.db.one('SELECT * FROM capability_grants WHERE subject_type=? AND subject_id=? AND capability=?', subjectType, subjectId, capability);
      const subjectRoles = subjectType === 'role' ? [subjectId] : ctx.privilegedRolesOf(subjectUser);
      const isDefaultCap = subjectRoles.some((role) => (ROLE_CAPABILITY_DEFAULTS[role] || []).includes(capability));
      if (action === 'revoke' && isDefaultCap && !(existingGrant && !existingGrant.revoked_at)) effectiveAction = 'deny';
      if (effectiveAction === 'deny' && user.role !== 'developer'
        && (subjectId === 'developer' || (subjectUser && ctx.isSuperAccount(subjectUser))))
        throw httpError(403, 'حجب صلاحيات المطور للمطور فقط', 'capability_deny_developer_forbidden');
      if (effectiveAction === 'deny' && ['capabilities.manage','system.manage','settings.manage'].includes(capability)
        && ((subjectType === 'user' && subjectId === user.id)
          || (subjectType === 'role' && [user.role, baseRole(user), ...grantedRoles(user)].includes(subjectId))))
        throw httpError(403, 'لا يمكنك حجب صلاحية إدارة النظام عن نفسك أو دورك', 'capability_deny_self_lockout_forbidden');
      const expiresAt = ['grant','deny'].includes(effectiveAction) ? (body.expiresAt || null) : null;
      if (action === 'grant' && !expiresAt) throw httpError(422, 'تاريخ انتهاء المنح الاستثنائي إلزامي', 'capability_expiry_required');
      if (expiresAt && !(Date.parse(expiresAt) > Date.now())) throw httpError(422, 'تاريخ انتهاء الصلاحية غير صحيح', 'capability_expiry_invalid');
      if (expiresAt && Date.parse(expiresAt) > Date.now() + CAPABILITY_GRANT_MAX_MS) throw httpError(422, 'المنح الاستثنائي بحد أقصى 90 يومًا', 'capability_expiry_too_long');
      if (effectiveAction === 'revoke' && !(existingGrant && !existingGrant.revoked_at)) {
        throw httpError(409, 'لا توجد صلاحية ممنوحة لإلغائها', 'capability_grant_not_found');
      }
      if (effectiveAction !== 'revoke') await ctx.db.run(`INSERT INTO capability_grants(id,subject_type,subject_id,capability,effect,granted_by,reason,expires_at,revoked_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,NULL,?,?) ON CONFLICT(subject_type,subject_id,capability)
        DO UPDATE SET effect=excluded.effect, granted_by=excluded.granted_by, reason=excluded.reason, expires_at=excluded.expires_at, revoked_at=NULL, created_at=excluded.created_at, updated_at=excluded.updated_at`,
        newId('cap'), subjectType, subjectId, capability, effectiveAction, user.id, reason, expiresAt, nowIso(), nowIso());
      else await ctx.db.run('UPDATE capability_grants SET revoked_at=?, reason=?, updated_at=? WHERE subject_type=? AND subject_id=? AND capability=?', nowIso(), reason, nowIso(), subjectType, subjectId, capability);
      await ctx.audit(user.id, 'capability', `${subjectType}:${subjectId}`, effectiveAction, { capability, effect: effectiveAction === 'revoke' ? null : effectiveAction, reason, expiresAt, grantedByRole: user.role, subjectType, subjectId });
      if (subjectType === 'user') await ctx.notify(subjectId, 'تحديث صلاحيات حسابك', effectiveAction === 'grant' ? 'اتضافت ليك صلاحية جديدة.' : 'اتسحبت منك صلاحية.');
      return json(request, 200, { ok: true, grants: await ctx.db.all('SELECT * FROM capability_grants ORDER BY updated_at DESC LIMIT 500') });
    }
    const powerUser = pathname.match(/^\/api\/admin\/power\/users\/([^/]+)\/action$/);
    if (method === 'POST' && powerUser) {
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', powerUser[1]);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      const action = String(body.action || ''); const reason = ctx.cleanReason(body);
      const capFor = { mode: 'users.mode', ban: 'users.ban', close: 'users.ban', reactivate: 'users.ban', revoke_sessions: 'users.sessions', force_profile: 'users.manage' }[action];
      if (!capFor) throw httpError(422, 'الإجراء غير صحيح');
      await ctx.requireCap(capFor);
      await ctx.assertUserDisciplineAllowed(user, target, action, body);
      const statements = [];
      if (action === 'mode') {
        const roles = [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))];
        if (!roles.length) throw httpError(422, 'اختر وضع الحساب');
        if (roles.includes('developer') && user.role !== 'developer') throw httpError(403, 'منح وضع المطور للمطور فقط', 'developer_grant_forbidden');
        if (roles.includes('admin') && !['admin','developer'].includes(user.role)) throw httpError(403, 'منح وضع المدير للمدير والمطور فقط', 'admin_grant_forbidden');
        if (user.role === 'support' && roles.some((r) => PRIVILEGED_ROLES.includes(r))) throw httpError(403, 'منح أي وضع إداري للمدير والمطور فقط', 'privileged_grant_forbidden');
        // Mode scope (Node parity): no self-escalation through the power
        // action; only a developer reshapes an admin/developer account.
        const targetRoles = grantedRoles(target);
        if (target.id === user.id && selfPrivilegedGrantAttempt(body, target, roles)) {
          await ctx.audit(user.id, 'user', target.id, 'mode_self_grant_denied', { reason, roles, actorRole: user.role });
          throw httpError(403, 'لا يمكنك منح أو تجديد وضعك الإداري بنفسك', 'mode_self_escalation_forbidden');
        }
        if (target.id !== user.id && user.role !== 'developer'
          && (targetRoles.includes('developer') || targetRoles.includes('admin') || ['developer','admin'].includes(baseRole(target)))) {
          throw httpError(403, 'تعديل وضع حساب إداري للمطور فقط', 'mode_admin_target_forbidden');
        }
        const activeRole = roles.includes(body.activeRole) ? body.activeRole : roles[0];
        const expiryPlan = roleGrantExpiryPlan(body, target, roles, baseRole(target), user.role);
        const temporaryRoles = expiryPlan ? Object.keys(JSON.parse(expiryPlan)) : [];
        // A temporary role must never become the permanent base role.
        const base = ['customer','captain','admin'].includes(roles[0]) && !temporaryRoles.includes(roles[0]) ? roles[0] : baseRole(target);
        statements.push(['UPDATE users SET role=?, multi_role_enabled=?, granted_roles=?, granted_role_expiries=?, active_role=?, verification_status=CASE WHEN ? THEN (CASE WHEN verification_status=\'not_required\' THEN \'pending\' ELSE verification_status END) ELSE verification_status END WHERE id=?',
          [base, roles.length > 1 || PRIVILEGED_ROLES.includes(activeRole) || temporaryRoles.length ? 1 : 0, JSON.stringify(roles), expiryPlan, activeRole, roles.includes('captain') ? 1 : 0, target.id]]);
        if (roles.includes('captain')) statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [target.id]]);
        // Privilege reshape revokes device sessions; live tokens never
        // silently gain or keep a changed mode.
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'ban') {
        if (body.permanent !== undefined && typeof body.permanent !== 'boolean')
          throw httpError(422, 'حدد هل الحظر دائم أم مؤقت', 'ban_permanent_invalid');
        const permanent = body.permanent === true; const hours = body.durationHours;
        if (!permanent && (typeof hours !== 'number' || !Number.isFinite(hours)
          || !(hours > 0 && hours <= 24 * 365))) throw httpError(422, 'حدد مدة الحظر بالساعات أو اختر دائم', 'ban_duration_invalid');
        statements.push(["UPDATE users SET status='suspended', ban_until=?, ban_reason=?, closed_at=NULL WHERE id=?",
          [permanent ? null : new Date(Date.now() + hours * 3600 * 1000).toISOString(), reason, target.id]]);
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'close') {
        statements.push(["UPDATE users SET status='closed', closed_at=?, ban_until=NULL, ban_reason=? WHERE id=?", [nowIso(), reason, target.id]]);
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'reactivate') {
        statements.push(["UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL", [target.id]]);
      } else if (action === 'revoke_sessions') {
        statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      } else if (action === 'force_profile') {
        statements.push(['UPDATE users SET force_profile_completion=? WHERE id=?', [body.enabled === false ? 0 : 1, target.id]]);
      }
      // Audit rides in the same batch as the mutation (atomic); a
      // reactivate that changed nothing must not leave a success audit,
      // so its audit row is guarded on the account now being active.
      const powerAudit = { reason, actorRole: user.role,
        before: { status: target.status, roles: grantedRoles(target), activeRole: target.active_role || baseRole(target), banUntil: target.ban_until || null, forceProfileCompletion: Boolean(target.force_profile_completion) },
        roles: action === 'mode' ? [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))] : (body.roles || null),
        activeRole: body.activeRole || null,
        roleExpiresAt: action === 'mode' ? roleGrantExpiries({ granted_role_expiries: (() => { try { return roleGrantExpiryPlan(body, target, [...new Set((Array.isArray(body.roles) ? body.roles : [body.activeRole || body.role]).filter((r) => SWITCHABLE_ROLES.includes(r)))], baseRole(target), user.role); } catch { return target.granted_role_expiries; } })() }) : null,
        durationHours: body.durationHours || null, permanent: Boolean(body.permanent) };
      statements.push(ctx.auditStatement(user.id, 'user', target.id, `power_${action}`, powerAudit,
        action === 'reactivate' ? { sql: "EXISTS (SELECT 1 FROM users WHERE id=? AND status='active' AND deleted_at IS NULL)", params: [target.id] } : null));
      const powerResults = await ctx.db.batch(statements);
      if (action === 'reactivate' && !changesOf(powerResults[0])) {
        throw httpError(409, 'الحساب ده مش مؤهل لإعادة التفعيل؛ الحساب المحذوف لا يرجع', 'account_not_reactivatable');
      }
      if (target.id !== user.id) await ctx.notify(target.id, 'تحديث على حسابك', action === 'ban' ? `اتوقف حسابك${body.permanent === true ? ' من غير تاريخ انتهاء مسجل' : ` لحد ${new Date(Date.now() + body.durationHours * 3600000).toISOString()}`}. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.` : { mode: 'اتغير وضع حسابك.', close: `اتقفل حسابك. السبب: ${reason}. تقدر تقدم اعتراض من «حسابك موقوف؟» في شاشة الدخول.`, reactivate: 'رجع حسابك نشطًا.', revoke_sessions: 'اتقفلت جلسات حسابك على الأجهزة.', force_profile: 'محتاج تكمل بيانات حسابك.' }[action]);
      return json(request, 200, { ok: true, user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', target.id)) });
    }
    if (method === 'POST' && pathname === '/api/admin/power/fee-exemptions') {
      await ctx.requireCap('fees.exempt');
      if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
      const kind = String(body.kind || 'orders'); const reason = ctx.cleanReason(body);
      if (!['orders','time','percent','fixed'].includes(kind)) throw httpError(422, 'نوع الإعفاء غير صحيح');
      const op = ctx.feeExemptionOperation(body, kind, reason);
      const orders = op.orders; const amount = op.amount;
      if ((op.amountInput !== null && !Number.isFinite(op.amountInput))
        || (op.ordersInput !== null && !Number.isFinite(op.ordersInput)))
        throw httpError(422, 'قيم الإعفاء غير صحيحة');
      if (kind === 'orders' && !(orders > 0 && orders <= 100)) throw httpError(422, 'عدد طلبات الإعفاء غير صحيح');
      if (kind === 'percent' && !(amount > 0 && amount <= 100)) throw httpError(422, 'نسبة الإعفاء من 1 إلى 100');
      if (kind === 'fixed' && !(amount > 0 && amount <= FINANCIAL_SINGLE_ACTOR_CAP_EGP)) throw httpError(422, 'مبلغ الإعفاء غير صحيح');
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim() || null;
      // Exact retry wins over target/expiry re-validation; a different
      // operation under the same key is a 409, never a false duplicate.
      if (key) {
        const existing = await ctx.db.one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key);
        if (await ctx.assertFeeExemptionIdempotency(existing, op))
          return json(request, 200, { ok: true, exemption: existing, duplicatePrevented: true });
      }
      await ctx.assertIncidentOpen('money');
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', op.userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      ctx.assertNotSelfDealing(user, target.id);
      if (kind === 'time' && !(op.expiresAt && Date.parse(op.expiresAt) > Date.now())) throw httpError(422, 'حدد تاريخ انتهاء الإعفاء');
      if (kind === 'time' && Date.parse(op.expiresAt) > Date.now() + 90 * 24 * 60 * 60 * 1000) throw httpError(422, 'إعفاء الفترة بحد أقصى 90 يومًا للمنح الواحد');
      const exemptionId = newId('feeex');
      const grantGuard = { sql: 'EXISTS (SELECT 1 FROM fee_exemptions WHERE id=?)', params: [exemptionId] };
      // One atomic D1 batch: the grant insert is guarded by the idempotency
      // key, and ledger/audit/notification only land if this grant landed.
      // A concurrent same-key grant therefore yields exactly one grant; the
      // loser is classified below as an exact duplicate or a 409 conflict.
      const statements = [
        [`INSERT INTO fee_exemptions(id,user_id,kind,amount,orders_total,orders_remaining,starts_at,expires_at,status,reason,created_by,idempotency_key,created_at,updated_at)
          SELECT ?,?,?,?,?,?,?,?, 'active',?,?,?,?,?
          WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM fee_exemptions WHERE idempotency_key=?)`,
          [exemptionId, target.id, kind, amount, orders, orders, op.startsAt, op.expiresAt,
            reason, user.id, key, nowIso(), nowIso(), key, key]],
        [`INSERT INTO ledger SELECT ?,?,?,?,?,?,?,? WHERE ${grantGuard.sql}`,
          [newId('led'), target.id, null, 'fee_exemption_granted', 0, `fee_exemption:${exemptionId}`,
            await ledgerMetadataJson({ operation: 'fee_exemption_grant', idempotencyKey: key, userId: target.id, kind,
              amountInput: op.amountInput, ordersInput: op.ordersInput, amount, orders,
              startsAt: op.startsAt, expiresAt: op.expiresAt, reason }), nowIso(), exemptionId]],
        ctx.auditStatement(user.id, 'fee_exemption', exemptionId, 'granted',
          { userId: target.id, kind, amount, orders, startsAt: op.startsAt, expiresAt: op.expiresAt, reason }, grantGuard),
        ...await ctx.notifyStatements(target.id, 'إعفاء من رسوم المنصة',
          kind === 'orders' ? `حصلت على إعفاء رسوم ${orders} طلب.` : 'حصلت على إعفاء من رسوم المنصة لفترة محددة.', null, grantGuard),
      ];
      await ctx.db.batch(statements);
      const created = await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', exemptionId);
      if (created) return json(request, 201, { ok: true, exemption: created });
      const raced = key ? await ctx.db.one('SELECT * FROM fee_exemptions WHERE idempotency_key=?', key) : null;
      if (await ctx.assertFeeExemptionIdempotency(raced, op))
        return json(request, 200, { ok: true, exemption: raced, duplicatePrevented: true });
      throw httpError(409, 'مفتاح منع التكرار مستخدم لمنح إعفاء رسوم مختلف', 'idempotency_conflict');
    }
    const feeExRevoke = pathname.match(/^\/api\/admin\/power\/fee-exemptions\/([^/]+)\/revoke$/);
    if (method === 'POST' && feeExRevoke) {
      await ctx.requireCap('fees.exempt');
      if (user.role === 'support') throw httpError(403, 'إعفاءات الرسوم للمدير والمطور فقط؛ خدمة العملاء تخفض رسوم طلب محدد حتى 50% بملاحظة للمدير', 'support_fee_discount_limit');
      const grant = await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', feeExRevoke[1]);
      if (!grant) throw httpError(404, 'الإعفاء غير موجود');
      const reason = ctx.cleanReason(body);
      const stamp = nowIso();
      const results = await ctx.db.batch([
        [`UPDATE fee_exemptions SET status='revoked', revoked_by=?, revoked_at=?, updated_at=? WHERE id=? AND status='active'`,
          [user.id, stamp, stamp, grant.id]],
        ctx.auditStatement(user.id, 'fee_exemption', grant.id, 'revoked', {
          reason, userId: grant.user_id, kind: grant.kind, amount: grant.amount,
          ordersRemaining: grant.orders_remaining, fromStatus: grant.status, toStatus: 'revoked',
          effect: 'stops_future_fee_exemption_without_deleting_history',
        }, { sql: 'EXISTS (SELECT 1 FROM fee_exemptions WHERE id=? AND status=? AND revoked_by=? AND revoked_at=?)',
          params: [grant.id, 'revoked', user.id, stamp] }),
      ]);
      return json(request, 200, { ok: true, duplicatePrevented: !changesOf(results?.[0]),
        exemption: await ctx.db.one('SELECT * FROM fee_exemptions WHERE id=?', grant.id) });
    }
    const captainFeeOrders = pathname.match(/^\/api\/admin\/power\/captains\/([^/]+)\/orders$/);
    if (method === 'GET' && captainFeeOrders) {
      await ctx.requireCap('fees.adjust');
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', decodeURIComponent(captainFeeOrders[1]));
      if (!captain || !hasGrantedRole(captain, 'captain')) throw httpError(404, 'الكابتن غير موجود');
      const page = pageParams(url, { defaultLimit: 30, maxLimit: 50 });
      const query = String(url.searchParams.get('q') || '').trim();
      // Arabic-normalized word search: «ابره» finds «إبرة» and Arabic
      // digits find Latin digits. Every word must match somewhere in
      // the fields this capability already exposes; no distance or
      // priority ordering is introduced.
      const words = normalizeArabicSearch(query).split(' ').filter(Boolean);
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
        .map((column) => arabicSearchSql(column)), statusLabelSql, typeLabelSql];
      const searchSql = words.map(() =>
        ` AND (${searchColumns.map((column) => `${column} LIKE ?`).join(' OR ')})`).join('');
      const searchParams = words.flatMap((word) =>
        searchColumns.map(() => `%${word}%`));
      const total = Number((await ctx.db.one(`SELECT COUNT(*) c FROM orders o WHERE o.captain_id=?${searchSql}`,
        captain.id, ...searchParams))?.c || 0);
      const rows = await ctx.db.all(`SELECT o.id,o.captain_id,o.type,o.status,o.details,o.proposed_fare,o.final_fare,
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
      const orders = [];
      for (const row of sliced.page) orders.push(await ctx.captainFeeOrderView(row, Number(row.prior_relief || 0)));
      return json(request, 200, { ok: true, captain: { id: captain.id, name: captain.name },
        captainDebt: await ctx.captainDebtView(captain.id),
        orders, total, pagination: { ...sliced.pagination, total } });
    }
const captainDebtSettlement = pathname.match(/^\/api\/admin\/power\/captains\/([^/]+)\/debt-settlements$/);
    if (method === 'POST' && captainDebtSettlement) {
      await ctx.requireCap('accounting.adjust');
      await ctx.assertIncidentOpen('money');
      const captain = await ctx.db.one('SELECT * FROM users WHERE id=?', decodeURIComponent(captainDebtSettlement[1]));
      if (!captain || !hasGrantedRole(captain, 'captain')) throw httpError(404, 'الكابتن غير موجود');
      ctx.assertNotSelfDealing(user, captain.id);
      const amount = money(body.amount);
      if (amount === null || amount <= 0) throw httpError(422, 'اكتب مبلغ سداد صحيح أكبر من صفر', 'debt_settlement_amount_invalid');
      const methodName = ['cash','instapay','wallet','bank','other'].includes(body.method) ? body.method : 'other';
      const referenceText = String(body.reference || '').trim().slice(0, 120) || null;
      const note = ctx.cleanReason(body, false);
      const key = String(request.headers.get('idempotency-key') || body.idempotencyKey || '').trim();
      if (key.length < 8) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
      const reference = await ledgerIdempotencyReference('captain_debt_settlement', key);
      const existing = await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference);
      if (existing) {
        if (existing.user_id !== captain.id || Number(existing.amount) !== amount
          || existing.type !== 'captain_debt_settlement')
          throw httpError(409, 'مفتاح منع التكرار مستخدم في عملية أخرى', 'debt_settlement_idempotency_conflict');
        return json(request, 200, { ok: true, duplicatePrevented: true,
          captainDebt: await ctx.captainDebtView(captain.id) });
      }
      const before = await ctx.captainDebtView(captain.id);
      const stamp = nowIso();
      // Guarded single-statement claim: the settlement lands only if
      // the derived debt still covers it at insert time, so concurrent
      // settlements can never overpay the debt.
      const inserted = await ctx.db.run(
        `INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
         SELECT ?,?,NULL,'captain_debt_settlement',?,?,?,?
         WHERE (SELECT COALESCE(SUM(COALESCE(platform_fee,0)+COALESCE(customer_fee,0)),0)
                  FROM orders WHERE captain_id=? AND status='completed'
                    AND debt_applied_at IS NOT NULL)
             - (SELECT COALESCE(SUM(amount),0) FROM ledger
                  WHERE user_id=? AND type='captain_debt_settlement') >= ? - 0.001
           AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference=?)`,
        newId('led'), captain.id, amount, reference,
        await ledgerMetadataJson({ method: methodName, reference: referenceText, note,
          idempotencyKey: key, debtBefore: before.debt,
          debtAfter: money(before.debt - amount), by: user.id, byRole: user.role }),
        stamp, captain.id, captain.id, amount, reference);
      if (!changesOf(inserted)) {
        const raced = await ctx.db.one('SELECT * FROM ledger WHERE reference=?', reference);
        if (raced && raced.user_id === captain.id && Number(raced.amount) === amount)
          return json(request, 200, { ok: true, duplicatePrevented: true,
            captainDebt: await ctx.captainDebtView(captain.id) });
        const current = await ctx.captainDebtView(captain.id);
        throw httpError(422, `مبلغ السداد أكبر من مديونية الكابتن الحالية (${current.debt} جنيهًا)`, 'debt_settlement_exceeds_debt');
      }
      const after = await ctx.syncCaptainDebt(captain.id);
      await ctx.audit(user.id, 'user', captain.id, 'captain_debt_settlement',
        { amount, method: methodName, reference: referenceText, note,
          debtBefore: before.debt, debtAfter: after.debt });
      await ctx.notify(captain.id, 'اتسجل سداد من مديونيتك',
        `اتسجل سداد ${amount} جنيهًا. اللي عليك لانجوبيا دلوقتي ${after.debt} جنيهًا.`);
      return json(request, 201, { ok: true, duplicatePrevented: false,
        amount, captainDebt: after });
    }
    const feeAdjustPreview = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment\/preview$/);
    if (method === 'POST' && feeAdjustPreview) {
      await ctx.requireCap('fees.adjust');
      const order = await ctx.getOrder(decodeURIComponent(feeAdjustPreview[1]));
      ctx.assertNotSelfDealing(user, null, order);
      return json(request, 200, { ok: true,
        feeAdjustmentPreview: await ctx.feeAdjustmentCalculation(user, order, body) });
    }
    const feeAdjust = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/fee-adjustment$/);
    if (method === 'POST' && feeAdjust) {
      await ctx.requireCap('fees.adjust');
      const order = await ctx.getOrder(feeAdjust[1]);
      ctx.assertNotSelfDealing(user, null, order);
      const reason = ctx.cleanReason(body);
      const preview = await ctx.feeAdjustmentCalculation(user, order, body);
      const { mode, percent, currentFee, reduction } = preview;
      const plan = preview;
      const managerNote = ctx.cleanManagerNote(body, user.role === 'support') || '';
      if (user.role === 'support' && mode === 'percent' && percent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim();
      if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
      const reference = await ledgerIdempotencyReference('fee_adjustment', key);
      const legacyReference = `fee_adjustment:${key}`;
      const operation = { operation: 'fee_adjustment', mode,
        percent: mode === 'percent' ? percent : null,
        amount: ['reduce','fixed'].includes(mode) ? Number(body.amount || 0)
          : mode === 'refund' && body.amount !== undefined && body.amount !== null ? Number(body.amount) : null,
        reason, managerNote: managerNote || null, by: user.id, orderId: order.id,
        type: mode === 'refund' ? 'fee_refund' : mode === 'waive' ? 'fee_waiver' : 'fee_reduction' };
      if (ctx.assertFeeAdjustmentIdempotency(await findLedgerByIdempotencyKey(ctx.db, 'fee_adjustment', key), operation)) {
        const freshOrder = await ctx.getOrder(order.id);
        return json(request, 200, { ok: true, duplicatePrevented: true,
          order: (await ctx.hasCap('orders.view')) || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
            ? await ctx.orderView(freshOrder, user) : ctx.supportOrderView(freshOrder) });
      }
      await ctx.assertIncidentOpen('money');
      if (!preview.eligible) throw httpError(409, preview.message, preview.code);
      if (body.expectedCurrentFee !== undefined && body.expectedCurrentFee !== null
        && Math.abs(Number(body.expectedCurrentFee) - currentFee) > 0.001)
        throw httpError(409, 'رسوم الطلب اتغيرت بعد المعاينة، راجعها وحاول تاني', 'fee_adjustment_conflict');
      if (!(reduction > 0)) throw httpError(422, 'قيمة تعديل الرسوم غير صحيحة');
      ctx.assertFeeReductionWithinCap(user, plan, currentFee, reduction);
      const floor = user.role === 'support' ? plan.supportFloor : 0;
      const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
      const stamp = nowIso();
      const expectedFee = money(currentFee - reduction);
      const results = await ctx.db.batch([
        // DB-01/M-15: every guard lives in the UPDATE itself (completed +
        // captain + exact previewed fee CAS + cumulative relief cap +
        // reference absence), so a concurrent relief makes this match 0
        // rows and nothing commits — never a fee cut without its ledger.
        [`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
          AND status='completed' AND captain_id IS NOT NULL AND platform_fee IS NOT NULL
          AND ABS(platform_fee-?)<0.001 AND platform_fee>=? AND platform_fee-?>=?-0.001
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))
          AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
            OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
              WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
                AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))) + ? <= ? + 0.001`,
          [reduction, stamp, order.id, currentFee, reduction, reduction, floor, reference, legacyReference,
            order.id, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]],
        [`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=? AND ABS(COALESCE(platform_fee,0)-?)<0.001)
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))
          AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
            OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
              WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
                AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))) + ? <= ? + 0.001`,
          [newId('led'), order.captain_id, order.id,
            operation.type, reduction, reference,
            await ledgerMetadataJson({ operation: operation.operation, mode, percent: operation.percent, amount: operation.amount, idempotencyKey: key, currentFee, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), reduction, reason, managerNote: managerNote || null, by: user.id, byRole: user.role }), stamp,
            order.id, stamp, expectedFee, reference, legacyReference, order.id, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]],
      ]);
      if (!changesOf(results?.[0]) || !changesOf(results?.[1])) {
        if (ctx.assertFeeAdjustmentIdempotency(await findLedgerByIdempotencyKey(ctx.db, 'fee_adjustment', key), operation)) {
          const freshOrder = await ctx.getOrder(order.id);
          return json(request, 200, { ok: true, duplicatePrevented: true,
            order: (await ctx.hasCap('orders.view')) || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
              ? await ctx.orderView(freshOrder, user) : ctx.supportOrderView(freshOrder) });
        }
        if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية، والأكتر يحتاج مدير أو مطور', 'support_fee_discount_limit');
        throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
      }
      await ctx.audit(user.id, 'order', order.id, 'fee_adjustment', { mode, reduction, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), reason, managerNote: managerNote || null });
      if (user.role === 'support') {
        const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50");
        for (const mgr of mgrs) if (mgr.id !== user.id) await ctx.notify(mgr.id, 'خصم رسوم من خدمة العملاء', `خصم ${reduction} جنيه على طلب. ملاحظة: ${managerNote}`, order.id);
      }
      if (order.captain_id) await ctx.notify(order.captain_id, 'تعديل رسوم طلب', `اتعدلت رسوم طلب بمقدار ${reduction} جنيه.`);
      const freshOrder = await ctx.getOrder(order.id);
      return json(request, 200, { ok: true, reduction, feeAdjustmentPreview: preview,
        order: (await ctx.hasCap('orders.view')) || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
          ? await ctx.orderView(freshOrder, user) : ctx.supportOrderView(freshOrder) });
    }
    const powerOrder = pathname.match(/^\/api\/admin\/power\/orders\/([^/]+)\/action$/);
    if (method === 'POST' && powerOrder) {
      const action = body.action;
      if (!['cancel','dispute','reassign','escalate','refund_fee'].includes(action)) throw httpError(422, 'إجراء الطلب غير صحيح', 'power_order_action_invalid');
      await ctx.requireCap(action === 'refund_fee' ? 'fees.adjust'
        : action === 'escalate' ? 'support.escalate' : 'orders.manage');
      const order = await ctx.getOrder(powerOrder[1]);
      if (action !== 'escalate') ctx.assertNotSelfDealing(user, null, order);
      const reason = ctx.cleanReason(body);
      const statements = [];
      let duplicatePrevented = false;
      let feeRefundGuard = null;
      let stateClaim = null;
      const actionEffect = { fromStatus: order.status,
        toStatus: action === 'cancel' ? 'cancelled' : action === 'dispute' ? 'disputed' : action === 'reassign' ? 'captain_selected' : order.status,
        orderType: order.type, actualPurchaseAmount: order.actual_purchase_amount ?? null,
        finalFare: order.final_fare ?? null,
        fromCaptainId: order.captain_id || null,
        captainId: action === 'reassign' ? (typeof body.captainId === 'string' ? body.captainId : null) : order.captain_id || null };
      if (action === 'cancel') {
        // State matrix + CAS claim token in ONE batch (M-07/DB-02): if
        // the order completed or entered dispute after this read, the
        // claim changes 0 rows and every guarded side effect, audit row
        // and notification below is a no-op; the caller gets 409.
        if (!adminOrderActionAllowed('cancel', order.status)) {
          throw httpError(409, order.status === 'disputed'
            ? 'الطلب في نزاع مفتوح؛ احسم النزاع أولًا بدل إلغائه من هنا'
            : 'لا يمكن إلغاء طلب مكتمل أو ملغي', 'order_status_changed');
        }
        const stamp = nowIso();
        const claimToken = newId('can');
        stateClaim = { token: claimToken };
        const guard = { sql: "EXISTS (SELECT 1 FROM orders WHERE id=? AND status='cancelled' AND cancellation_token=?)",
          params: [order.id, claimToken] };
        statements.push([`UPDATE orders SET status='cancelled', cancelled_by=?, cancellation_token=?,
          cancellation_reason=?, cancelled_at=?, updated_at=? WHERE id=? AND status=?`,
          [user.id, claimToken, reason, stamp, stamp, order.id, order.status]]);
        statements.push([`UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending' AND ${guard.sql}`,
          [stamp, order.id, ...guard.params]]);
        statements.push([`UPDATE delivery_confirmation_codes SET status='superseded', updated_at=?
          WHERE order_id=? AND status IN ('active','locked','frozen') AND ${guard.sql}`,
          [stamp, order.id, ...guard.params]]);
        statements.push(ctx.auditStatement(user.id, 'order', order.id, 'power_cancel', { reason, ...actionEffect }, guard));
        if (order.customer_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.customer_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id, guard));
        if (order.captain_id && order.captain_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.captain_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id, guard));
      } else if (action === 'dispute') {
        // Staff freeze/review path (Node parity): orders.manage can stop
        // execution without cancelling or inventing a money settlement.
        // against_id stays NULL, so no trust incident is created.
        if (!orderTransitionAllowed('dispute', order.status)) {
          throw httpError(409, order.status === 'disputed'
            ? 'النزاع مفتوح بالفعل على الطلب ده'
            : 'لا يمكن فتح نزاع على طلب منتهي', 'order_status_changed');
        }
        const stamp = nowIso();
        const complaintId = newId('cmp');
        actionEffect.complaintId = complaintId;
        const guard = { sql: "EXISTS (SELECT 1 FROM orders WHERE id=? AND status='disputed' AND pre_dispute_status=?)",
          params: [order.id, order.status] };
        stateClaim = { token: complaintId };
        statements.push([`UPDATE orders SET pre_dispute_status=?, status='disputed', updated_at=?
          WHERE id=? AND status=?`, [order.status, stamp, order.id, order.status]]);
        statements.push([`INSERT INTO complaints(id,order_id,reporter_id,against_id,category,details,status,sla_due_at,created_at,updated_at)
          SELECT ?,?,?,NULL,'dispute',?,'open',?,?,? WHERE ${guard.sql}`,
          [complaintId, order.id, user.id, reason,
            new Date(Date.now() + COMPLAINT_SLA_HOURS * 3600000).toISOString(), stamp, stamp,
            ...guard.params]]);
        statements.push([`UPDATE delivery_confirmation_codes SET status='frozen', updated_at=?
          WHERE order_id=? AND status IN ('active','locked') AND ${guard.sql}`,
          [stamp, order.id, ...guard.params]]);
        statements.push(ctx.auditStatement(user.id, 'order', order.id, 'power_dispute',
          { reason, ...actionEffect }, guard));
        if (order.customer_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.customer_id, 'اتفتح نزاع على طلبك', reason, order.id, guard));
        if (order.captain_id && order.captain_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.captain_id, 'اتفتح نزاع على طلبك', reason, order.id, guard));
      } else if (action === 'reassign') {
        const captain = typeof body.captainId === 'string' ? await ctx.db.one('SELECT * FROM users WHERE id=?', body.captainId) : null;
        if (!captain || !hasGrantedRole(captain, 'captain') || captain.verification_status !== 'verified') throw httpError(422, 'اختر كابتن موثق لإعادة التعيين');
            if (captain.status !== 'active' || captain.deleted_at
              || [captain.order_suspended_until, captain.trust_order_suspended_until, captain.ban_until]
                .some((until) => until && Date.parse(until) > Date.now()))
              throw httpError(409, 'الكابتن موقوف دلوقتي؛ اختر كابتن تاني', 'captain_suspended');
        await ctx.assertCaptainEligibleForOrder(
          order, await ctx.db.one('SELECT * FROM users WHERE id=?', order.customer_id), captain,
        );
        // State matrix (M-08): only pre-execution assigned states may
        // change captain; published has no agreed fare, disputed must be
        // resolved first, delivered has a live code, and purchased/
        // en_route means goods or passenger are with the current captain.
        if (!adminOrderActionAllowed('reassign', order.status)) {
          throw httpError(409, order.status === 'disputed'
            ? 'الطلب في نزاع مفتوح؛ احسم النزاع أولًا قبل إعادة الإسناد'
            : 'لا يمكن إعادة إسناد الطلب في حالته الحالية', 'order_status_changed');
        }
        if (captain.id === order.captain_id) throw httpError(409, 'الكابتن ده مسند للطلب بالفعل', 'captain_already_assigned');
        await ctx.assertCaptainDebtAllowsNewOrder(captain.id);
        if (!(Number(order.final_fare) > 0)) throw httpError(409, 'لا توجد أجرة متفق عليها لإعادة الإسناد', 'reassign_fare_missing');
        const stamp = nowIso();
        const claimToken = newId('asg');
        stateClaim = { token: claimToken };
        const guard = { sql: "EXISTS (SELECT 1 FROM orders WHERE id=? AND status='captain_selected' AND captain_id=? AND assignment_token=?)",
          params: [order.id, captain.id, claimToken] };
        statements.push([`UPDATE orders SET captain_id=?, status='captain_selected', assignment_token=?,
          pre_dispute_status=NULL, actual_purchase_amount=NULL, invoice_data=NULL, substitute_text=NULL,
          approved_purchase_limit=NULL, approved_substitute_text=NULL, price_approval_status='not_needed',
          updated_at=? WHERE id=? AND status=? AND captain_id IS ?`,
          [captain.id, claimToken, stamp, order.id, order.status, order.captain_id || null]]);
        statements.push([`UPDATE offers SET status='rejected', updated_at=? WHERE order_id=? AND status='pending' AND ${guard.sql}`,
          [stamp, order.id, ...guard.params]]);
        statements.push([`UPDATE delivery_confirmation_codes SET status='superseded', updated_at=?
          WHERE order_id=? AND status IN ('active','locked','frozen') AND ${guard.sql}`,
          [stamp, order.id, ...guard.params]]);
        statements.push(ctx.auditStatement(user.id, 'order', order.id, 'power_reassign', { reason, ...actionEffect }, guard));
        // Notifications are guarded statements in the same batch, never
        // sent before the claim commits.
        statements.push(...await ctx.notifyStatements(captain.id, 'اتعينت على طلب من خدمة العملاء', reason, order.id, guard));
        if (order.captain_id && order.captain_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.captain_id, 'اتنقل الطلب لكابتن تاني', reason, order.id, guard));
        if (order.customer_id !== user.id)
          statements.push(...await ctx.notifyStatements(order.customer_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id, guard));
      } else if (action === 'escalate') {
        if (await ctx.db.one(`SELECT id FROM audit_log WHERE actor_id=? AND entity='order' AND entity_id=?
          AND action='power_escalate' AND created_at>=? LIMIT 1`,
          user.id, order.id, new Date(Date.now() - 3600 * 1000).toISOString())) duplicatePrevented = true;
        const mgrs = duplicatePrevented ? [] : await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50");
        for (const mgr of mgrs) if (mgr.id !== user.id) await ctx.notify(mgr.id, 'تصعيد طلب للمدير', reason, order.id);
      } else if (action === 'refund_fee') {
        const fee = Number(order.platform_fee || 0);
        const plan = await ctx.feeCapPlan(order, fee);
        const percentInput = body.percent ?? (user.role === 'support' ? 50 : 100);
        if (typeof percentInput !== 'number' || !Number.isFinite(percentInput) || percentInput < 0 || percentInput > 100)
          throw httpError(422, 'نسبة تخفيض الرسوم غير صحيحة', 'fee_adjustment_percent_invalid');
        const rawPercent = percentInput;
        if (user.role === 'support' && rawPercent > 50) throw httpError(403, 'خصم خدمة العملاء بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
        const managerNote = ctx.cleanManagerNote(body, user.role === 'support') || '';
        const pct = rawPercent;
        const reduction = money((user.role === 'support' ? plan.originalFee : fee) * pct / 100);
        Object.assign(actionEffect, { percent: rawPercent, reduction, originalFee: plan.originalFee,
          currentFee: fee, nextFee: money(fee - reduction), priorRelief: plan.priorRelief,
          cumulativeRelief: money(plan.priorRelief + reduction), managerNote: managerNote || null });
        const key = String(body.idempotencyKey || '').trim();
        if (!key) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
        const reference = await ledgerIdempotencyReference('fee_adjustment', key);
      const legacyReference = `fee_adjustment:${key}`;
        const operation = { operation: 'refund_fee', mode: 'refund_fee', percent: rawPercent, amount: null,
          reason, managerNote: managerNote || null, by: user.id, orderId: order.id, type: 'fee_refund' };
        if (ctx.assertFeeAdjustmentIdempotency(await findLedgerByIdempotencyKey(ctx.db, 'fee_adjustment', key), operation)) {
          duplicatePrevented = true;
        } else {
          await ctx.assertIncidentOpen('money');
          if (order.status !== 'completed' || !order.captain_id
            || order.platform_fee === null || order.platform_fee === undefined)
            throw httpError(409, 'استرداد الرسوم متاح بس بعد اكتمال الطلب وتحصيل الرسوم فعليًا', 'fee_adjustment_order_not_completed');
          if (body.expectedCurrentFee !== undefined && body.expectedCurrentFee !== null
            && Math.abs(Number(body.expectedCurrentFee) - fee) > 0.001)
            throw httpError(409, 'رسوم الطلب اتغيرت بعد المعاينة، راجعها وحاول تاني', 'fee_adjustment_conflict');
          if (!(reduction > 0)) throw httpError(422, 'لا توجد رسوم لاستردادها');
          ctx.assertFeeReductionWithinCap(user, plan, fee, reduction);
          const floor = user.role === 'support' ? plan.supportFloor : 0;
          const reliefCap = user.role === 'support' ? plan.supportMaxRelief : plan.originalFee;
          const stamp = nowIso();
          const expectedFee = money(fee - reduction);
          feeRefundGuard = { reference, legacyReference, key, stamp, expectedFee, managerNote, reduction, operation };
          statements.push([`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
            AND status='completed' AND captain_id IS NOT NULL AND platform_fee IS NOT NULL
            AND ABS(platform_fee-?)<0.001 AND platform_fee>=? AND platform_fee-?>=?-0.001
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))
            AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
            OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
              WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
                AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))) + ? <= ? + 0.001`,
            [reduction, stamp, order.id, fee, reduction, reduction, floor, reference, legacyReference,
              order.id, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]]);
          statements.push([`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
            SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=? AND ABS(COALESCE(platform_fee,0)-?)<0.001)
            AND NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))
            AND (SELECT COALESCE(SUM(amount),0) FROM ledger WHERE order_id=? AND (type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')})
            OR (type='reversal' AND EXISTS (SELECT 1 FROM ledger original
              WHERE original.reference=json_extract(ledger.metadata,'$.reversesReference')
                AND original.type IN (${FEE_RELIEF_LEDGER_TYPES.map(() => '?').join(',')}))))) + ? <= ? + 0.001`,
            [newId('led'), order.captain_id, order.id, 'fee_refund', reduction, reference,
              await ledgerMetadataJson({ operation: operation.operation, mode: operation.mode, percent: operation.percent, amount: null, idempotencyKey: key, reason, managerNote: managerNote || null, originalFee: plan.originalFee, priorRelief: plan.priorRelief, cumulativeRelief: money(plan.priorRelief + reduction), by: user.id, byRole: user.role }), stamp,
              order.id, stamp, expectedFee, reference, legacyReference, order.id, ...FEE_RELIEF_LEDGER_TYPES, ...FEE_RELIEF_LEDGER_TYPES, reduction, reliefCap]]);
        }
      }
      const results = statements.length ? await ctx.db.batch(statements) : [];
      if (stateClaim && !changesOf(results?.[0])) {
        throw httpError(409, 'حالة الطلب اتغيرت؛ حدّث الصفحة وحاول تاني', 'order_status_changed');
      }
      if (feeRefundGuard && (!changesOf(results?.[0]) || !changesOf(results?.[1]))) {
        if (ctx.assertFeeAdjustmentIdempotency(await findLedgerByIdempotencyKey(ctx.db, 'fee_adjustment', feeRefundGuard.key), feeRefundGuard.operation)) duplicatePrevented = true;
        else if (user.role === 'support') throw httpError(403, 'خصم خدمة العملاء تراكميًا بحد أقصى 50% من رسوم المنصة الأصلية', 'support_fee_discount_limit');
        else throw httpError(409, 'رسوم الطلب اتغيرت، راجعها وحاول تاني', 'fee_adjustment_conflict');
      }
      if (!duplicatePrevented && !stateClaim) {
        if (feeRefundGuard && user.role === 'support') {
          const mgrs = await ctx.db.all("SELECT id FROM users WHERE status='active' AND (role IN ('admin','developer') OR (multi_role_enabled=1 AND ((granted_roles LIKE '%\"admin\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.admin') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.admin')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.admin')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) OR (granted_roles LIKE '%\"developer\"%' AND (CASE WHEN granted_role_expiries IS NULL THEN 1 WHEN NOT json_valid(granted_role_expiries) OR json_type(granted_role_expiries)<>'object' THEN 0 WHEN json_type(granted_role_expiries,'$.developer') IS NULL THEN 1 WHEN json_type(granted_role_expiries,'$.developer')<>'text' THEN 0 WHEN strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(granted_role_expiries,'$.developer')) > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 1 ELSE 0 END)=1) ))) LIMIT 50");
          for (const mgr of mgrs) if (mgr.id !== user.id) await ctx.notify(mgr.id, 'استرداد رسوم من خدمة العملاء', feeRefundGuard.managerNote, order.id);
        }
        await ctx.audit(user.id, 'order', order.id, `power_${action}`, { reason, ...actionEffect });
        if (order.customer_id !== user.id) await ctx.notify(order.customer_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
        if (order.captain_id && order.captain_id !== user.id) await ctx.notify(order.captain_id, 'تحديث على طلبك من خدمة العملاء', reason, order.id);
      }
      const freshOrder = await ctx.getOrder(order.id);
      return json(request, 200, { ok: true, duplicatePrevented, complaintId: actionEffect.complaintId || null,
        order: (await ctx.hasCap('orders.view')) || freshOrder.customer_id === user.id || freshOrder.captain_id === user.id
          ? await ctx.orderView(freshOrder, user) : ctx.supportOrderView(freshOrder) });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting/legacy-report') {
      await ctx.requireCap('accounting.view');
      return json(request, 200, { report: await ctx.accountingLegacyReport() });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting/economy') {
      await ctx.requireCap('accounting.view');
      const month = url.searchParams.get('month') || cairoDateKey().slice(0, 7);
      return json(request, 200, { report: await ctx.platformEconomyReport(
        month, url.searchParams.get('operatingCosts') ?? 0) });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting') {
      await ctx.requireCap('accounting.view');
      const { filters, rows, pagination } = await ctx.accountingLedgerPage(url);
      const statementBalance = filters.userId ? (await ctx.db.one(`SELECT COALESCE(SUM(amount),0) balance FROM ledger
        WHERE user_id=? AND ${ctx.ledgerBalanceSql()}
          AND (? IS NULL OR type=?) AND (? IS NULL OR created_at>=?) AND (? IS NULL OR created_at<=?)`,
        filters.userId, filters.type, filters.type, filters.from, filters.from, filters.to, filters.to)).balance : 0;
      return json(request, 200, { summary: await ctx.accountingSummary(filters.from, filters.to, filters.userId), ledger: rows,
        pagination, metadata: { generatedAt: nowIso(), filters, rowCount: rows.length,
          isComplete: pagination.isComplete, nextCursor: pagination.nextCursor },
        statement: filters.userId ? { user: ctx.supportUserView(await ctx.db.one('SELECT * FROM users WHERE id=?', filters.userId)), balance: statementBalance } : null });
    }
    if (method === 'GET' && pathname === '/api/admin/power/accounting/export.csv') {
      await ctx.requireCap('accounting.export');
      await rateLimit(ctx, request, 'admin-export', `${user.id}:accounting`);
      const { filters, rows, pagination } = await ctx.accountingLedgerPage(url, { defaultLimit: 1000, maxLimit: 5000 });
      const generatedAt = nowIso();
      await ctx.audit(user.id, 'ledger', 'export', 'accounting_exported', { rows: rows.length, filters,
        cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
      const headers = { ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ingobia-accounting.csv"', 'Cache-Control': 'no-store',
        'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
        'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
        'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
      if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
      return new Response(`\ufeff${ctx.toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at'])}`, { status: 200, headers });
    }
    if (method === 'POST' && pathname === '/api/admin/power/accounting/adjustments') {
      await ctx.requireCap('accounting.adjust');
      const reason = ctx.cleanReason(body);
      const key = String(request.headers.get('Idempotency-Key') || body.idempotencyKey || '').trim();
      if (!key || key.length > 200) throw httpError(422, 'مفتاح منع التكرار مطلوب', 'idempotency_key_required');
      const rawAmount = body.amount === '' || body.amount === null || body.amount === undefined ? null : money(body.amount);
      const plan = await ctx.validateAccountingSettlement(user, body, rawAmount);
      const reference = await ledgerIdempotencyReference('accounting_adjustment', key);
      const legacyReference = `accounting_adjustment:${key}`;
      const keyHash = await sha256Hex(key);
      const existing = await findLedgerByIdempotencyKey(ctx.db, 'accounting_adjustment', key);
      if (existing) {
        if (!ctx.accountingIdempotencyMatches(existing, plan, key, reason, keyHash))
          throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
        return json(request, 200, { ok: true, duplicatePrevented: true, entry: existing, summary: await ctx.accountingSummary() });
      }
      if (plan.priorReversal) {
        if ((plan.priorIdempotencyKey === key || plan.priorIdempotencyKeyHash === keyHash) && ctx.accountingIdempotencyMatches(plan.priorReversal, plan, key, reason, keyHash))
          return json(request, 200, { ok: true, duplicatePrevented: true, entry: plan.priorReversal, summary: await ctx.accountingSummary() });
        throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
      }
      // Money frozen while its order dispute is open (Node parity); exact
      // retries above return the landed entry, freeze lifts at decision.
      if (plan.orderId && plan.orderStatus === 'disputed')
        throw httpError(409, 'الطلب في نزاع مفتوح؛ التسوية المرتبطة به تتسجل بعد قرار النزاع', 'dispute_money_frozen');
      await ctx.assertIncidentOpen('money');
      const entryId = newId('led'); const stamp = nowIso();
      const effect = plan.reversalEffect;
      const metadata = await ledgerMetadataJson({ reason, by: user.id, byRole: user.role, idempotencyKey: key,
        reversesReference: plan.reversesReference || null, reversesEntryId: plan.original?.id || null,
        originalType: plan.original?.type || null, unit: effect?.unit || 'EGP',
        rewardAmount: effect?.quantity ?? null,
        operationalEffect: plan.feeSettlement ? 'reduce_platform_fee' : effect?.kind || null,
        feeSettlement: plan.feeSettlement || null });
      // One D1 batch: guarded ledger insert + audit + notification/outbox.
      // The insert re-checks reference absence, user/order existence and
      // relationship, and (for reversal) original identity/value/target and
      // no prior reversal, so a concurrent settlement cannot slip between
      // validation and write. Audit/notify only fire if this entry landed.
      const guards = ['NOT EXISTS (SELECT 1 FROM ledger WHERE reference IN (?,?))'];
      const guardParams = [reference, legacyReference];
      if (plan.userId) { guards.push("EXISTS (SELECT 1 FROM users WHERE id=? AND status<>'deleted')"); guardParams.push(plan.userId); }
      if (plan.orderId) {
        guards.push(plan.userId
          ? "EXISTS (SELECT 1 FROM orders WHERE id=? AND status<>'disputed' AND (customer_id=? OR captain_id=?))"
          : "EXISTS (SELECT 1 FROM orders WHERE id=? AND status<>'disputed')");
        guardParams.push(plan.orderId, ...(plan.userId ? [plan.userId, plan.userId] : []));
      }
      if (plan.type === 'reversal') {
        guards.push(`EXISTS (SELECT 1 FROM ledger original WHERE original.id=? AND original.reference=?
          AND original.type NOT IN ('reversal','platform_fee','fee_exemption_applied')
          AND ABS(original.amount + ?) <= 0.005
          AND COALESCE(original.user_id,'')=COALESCE(?,'') AND COALESCE(original.order_id,'')=COALESCE(?,'')
          AND NOT EXISTS (SELECT 1 FROM ledger prior WHERE prior.type='reversal'
            AND json_extract(prior.metadata,'$.reversesReference')=original.reference))`);
        guardParams.push(plan.original.id, plan.reversesReference, plan.amount, plan.userId, plan.orderId);
      }
      // Operational preconditions ride inside the ledger guard itself;
      // effect statements below are then gated on this entry landing, all
      // in one D1 batch transaction (no interleaving between them).
      if (plan.feeSettlement) {
        guards.push(`EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed'
          AND captain_id=? AND ABS(platform_fee-?)<0.001)`);
        guardParams.push(plan.orderId, plan.userId, plan.feeSettlement.currentFee);
      } else if (effect?.kind === 'restore_fee') {
        guards.push(`EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed'
          AND captain_id=? AND ABS(platform_fee-?)<0.001)`);
        guardParams.push(plan.orderId, plan.userId, effect.currentFee);
      } else if (effect?.kind === 'debit_fare_credit') {
        guards.push('EXISTS (SELECT 1 FROM users WHERE id=? AND fare_credit_balance>=?-0.001)');
        guardParams.push(plan.userId, effect.quantity);
      } else if (effect?.kind === 'restore_fare_credit_applied') {
        guards.push(`EXISTS (SELECT 1 FROM orders WHERE id=? AND status='completed'
          AND customer_id=? AND fare_credit_applied>=?-0.001)`);
        guardParams.push(plan.orderId, plan.userId, effect.quantity);
      } else if (effect?.kind === 'debit_points') {
        guards.push('EXISTS (SELECT 1 FROM point_wallets WHERE captain_id=? AND balance>=?)');
        guardParams.push(plan.userId, effect.quantity);
      } else if (effect?.kind === 'debit_exempt_orders') {
        guards.push('EXISTS (SELECT 1 FROM users WHERE id=? AND fee_exempt_orders>=?)');
        guardParams.push(plan.userId, effect.quantity);
      }
      const statements = [[`INSERT INTO ledger(id,user_id,order_id,type,amount,reference,metadata,created_at)
          SELECT ?,?,?,?,?,?,?,? WHERE ${guards.join(' AND ')}`,
        [entryId, plan.userId, plan.orderId, plan.type, plan.amount, reference, metadata, stamp, ...guardParams]]];
      const landed = 'EXISTS (SELECT 1 FROM ledger WHERE id=?)';
      if (plan.feeSettlement) {
        statements.push([`UPDATE orders SET platform_fee=platform_fee-?, updated_at=? WHERE id=?
          AND status='completed' AND captain_id=? AND ABS(platform_fee-?)<0.001 AND ${landed}`,
          [plan.amount, stamp, plan.orderId, plan.userId, plan.feeSettlement.currentFee, entryId]]);
      } else if (effect?.kind === 'restore_fee') {
        statements.push([`UPDATE orders SET platform_fee=platform_fee+?, updated_at=? WHERE id=?
          AND status='completed' AND captain_id=? AND ABS(platform_fee-?)<0.001 AND ${landed}`,
          [effect.quantity, stamp, plan.orderId, plan.userId, effect.currentFee, entryId]]);
      } else if (effect?.kind === 'debit_fare_credit') {
        statements.push([`UPDATE users SET fare_credit_balance=fare_credit_balance-?
          WHERE id=? AND fare_credit_balance>=?-0.001 AND ${landed}`,
          [effect.quantity, plan.userId, effect.quantity, entryId]]);
      } else if (effect?.kind === 'restore_fare_credit_applied') {
        statements.push([`UPDATE orders SET fare_credit_applied=fare_credit_applied-?, updated_at=?
          WHERE id=? AND status='completed' AND customer_id=? AND fare_credit_applied>=?-0.001 AND ${landed}`,
          [effect.quantity, stamp, plan.orderId, plan.userId, effect.quantity, entryId]]);
        statements.push([`UPDATE users SET fare_credit_balance=fare_credit_balance+? WHERE id=?
          AND EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=?) AND ${landed}`,
          [effect.quantity, plan.userId, plan.orderId, stamp, entryId]]);
      } else if (effect?.kind === 'debit_points') {
        statements.push([`UPDATE point_wallets SET balance=balance-?
          WHERE captain_id=? AND balance>=? AND ${landed}`,
          [effect.quantity, plan.userId, effect.quantity, entryId]]);
      } else if (effect?.kind === 'debit_exempt_orders') {
        statements.push([`UPDATE users SET fee_exempt_orders=fee_exempt_orders-?
          WHERE id=? AND fee_exempt_orders>=? AND ${landed}`,
          [effect.quantity, plan.userId, effect.quantity, entryId]]);
      }
      const auditStmt = ctx.auditStatement(user.id, 'ledger', entryId, 'accounting_adjustment',
        { type: plan.type, amount: plan.amount, reason, userId: plan.userId, orderId: plan.orderId,
          reversesReference: plan.reversesReference || null });
      statements.push([`${auditStmt[0].replace('VALUES(?,?,?,?,?,?,?)', 'SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ledger WHERE id=?)')}`,
        [...auditStmt[1], entryId]]);
      if (plan.userId) statements.push(...await ctx.notifyStatements(plan.userId, 'تسوية على حسابك',
        'اتسجلت تسوية محاسبية على حسابك، راجع كشف حسابك أو كلم خدمة العملاء.', plan.orderId,
        { sql: 'EXISTS (SELECT 1 FROM ledger WHERE id=?)', params: [entryId] }));
      const results = await ctx.db.batch(statements);
      if (!changesOf(results[0])) {
        const raced = await findLedgerByIdempotencyKey(ctx.db, 'accounting_adjustment', key);
        if (raced && ctx.accountingIdempotencyMatches(raced, plan, key, reason, keyHash))
          return json(request, 200, { ok: true, duplicatePrevented: true, entry: raced, summary: await ctx.accountingSummary() });
        if (raced) throw httpError(409, 'مفتاح منع التكرار مستخدم لتسوية مختلفة', 'idempotency_conflict');
        if (plan.type === 'reversal') {
          const priorRows = await ctx.db.all("SELECT * FROM ledger WHERE type='reversal'");
          const prior = priorRows.find((row) => ctx.parseLedgerMetadata(row).reversesReference === plan.reversesReference);
          if (prior) throw httpError(409, 'القيد الأصلي تم عكسه بالفعل', 'reversal_already_exists');
        }
        // Target state changed during the batch; surface the precise reason.
        const freshPlan = await ctx.validateAccountingSettlement(user, body, rawAmount);
        if (freshPlan.orderId && freshPlan.orderStatus === 'disputed')
          throw httpError(409, 'الطلب في نزاع مفتوح؛ التسوية المرتبطة به تتسجل بعد قرار النزاع', 'dispute_money_frozen');
        throw httpError(409, 'تعذر تسجيل التسوية بسبب تغيير متزامن، راجع البيانات وحاول مرة أخرى', 'accounting_settlement_conflict');
      }
      return json(request, 201, { ok: true, duplicatePrevented: false,
        entry: await ctx.db.one('SELECT * FROM ledger WHERE id=?', entryId), summary: await ctx.accountingSummary() });
    }
    const notificationRetry = pathname.match(/^\/api\/admin\/power\/notification-deliveries\/([^/]+)\/retry$/);
    if (method === 'POST' && notificationRetry) {
      await ctx.requireCap('notifications.manage');
      await ctx.assertIncidentOpen('notifications');
      const reason = ctx.cleanReason(body);
      let deliveryId = notificationRetry[1];
      try { deliveryId = decodeURIComponent(deliveryId); } catch { /* malformed id reads as not found */ }
      const row = await ctx.db.one('SELECT * FROM notification_deliveries WHERE id=?', deliveryId);
      if (!row) throw httpError(404, 'تسليم الإشعار غير موجود', 'notification_delivery_not_found');
      if (row.status === 'sent') throw httpError(409, 'الإشعار اتبعت بالفعل ومش هيتبعت تاني', 'notification_delivery_already_sent');
      if (row.status !== 'failed' || row.channel !== 'fcm') {
        throw httpError(409, 'إعادة الإرسال متاحة بس لتسليم FCM فاشل', 'notification_delivery_not_retryable');
      }
      const target = await ctx.db.one(`SELECT d.id FROM notification_deliveries d
        JOIN notifications n ON n.id=d.notification_id AND n.user_id=d.user_id
        JOIN push_devices p ON p.id=d.device_id AND p.user_id=d.user_id AND p.status='active'
        WHERE d.id=?`, deliveryId);
      if (!target) throw httpError(409, 'جهاز الإشعار أو الإشعار نفسه مش متاح دلوقتي', 'notification_delivery_target_unavailable');
    const manualRetries = (await ctx.db.one(`SELECT COUNT(*) c FROM audit_log
      WHERE entity='notification_delivery' AND entity_id=?
        AND action='notification_delivery_retry'`, deliveryId))?.c || 0;
    if (manualRetries >= 3) {
      throw httpError(409, 'وصلت إعادة إرسال الإشعار ده لحدها الأقصى', 'notification_delivery_retry_limit');
    }
      const stamp = nowIso();
      // One D1 batch: the audit row is inserted only while the delivery
      // is still failed, and the transition is conditional on the same
      // state — a concurrent retry loser matches neither statement, so
      // exactly one retry is queued and a sent delivery never re-queues.
      const results = await ctx.db.batch([
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM notification_deliveries
            WHERE id=? AND status='failed' AND channel='fcm')`,
          [newId('aud'), user.id, 'notification_delivery', deliveryId, 'notification_delivery_retry',
            JSON.stringify(sanitizeMetadata({ reason, userId: row.user_id, channel: row.channel, fromStatus: row.status,
              toStatus: 'pending_provider', effect: 'queues_one_retry_for_failed_delivery_only',
              previousAttempts: Number(row.attempts || 0),
              previousError: sanitizeOperationalCode(row.last_error, 'fcm_send_failed') })), stamp, deliveryId]],
        [`UPDATE notification_deliveries
          SET status='pending_provider', attempts=0, next_attempt_at=?, provider_message_id=NULL, updated_at=?
          WHERE id=? AND status='failed' AND channel='fcm'`, [stamp, stamp, deliveryId]],
      ]);
      if (!changesOf(results?.[1])) {
        const current = await ctx.db.one('SELECT status FROM notification_deliveries WHERE id=?', deliveryId);
        if (current?.status === 'sent') throw httpError(409, 'الإشعار اتبعت بالفعل ومش هيتبعت تاني', 'notification_delivery_already_sent');
        throw httpError(409, 'حالة تسليم الإشعار اتغيرت؛ حدّث الصفحة', 'notification_delivery_changed');
      }
      const delivery = await ctx.db.one(`SELECT id,notification_id,user_id,device_id,channel,status,
        attempts,next_attempt_at,last_error,created_at,updated_at
        FROM notification_deliveries WHERE id=?`, deliveryId);
      operationalLog('info', 'fcm_delivery_retry_queued', { count: 1 });
      return json(request, 200, { ok: true, delivery });
    }
    if (method === 'GET' && pathname === '/api/admin/power/referral-reviews') {
      await ctx.requireCap('referrals.manage');
      const rows = await ctx.db.all(`SELECT r.id, r.referrer_id, r.referred_id, r.exempt_orders,
          r.status, r.risk_review_status, r.risk_reasons, r.created_at, r.updated_at,
          referrer.name AS referrer_name, referred.name AS referred_name
        FROM referral_rewards r
        JOIN users referrer ON referrer.id=r.referrer_id
        JOIN users referred ON referred.id=r.referred_id
        WHERE r.status='pending' AND r.risk_review_status='pending_review'
        ORDER BY r.updated_at DESC, r.id DESC LIMIT 100`);
      const reviews = [];
      for (const row of rows) {
        const signals = await ctx.db.all(`SELECT id, signal_type, severity, status, details, created_at
          FROM account_risk_signals WHERE user_id=? AND related_user_id=? AND status='open'
          ORDER BY created_at, id`, row.referred_id, row.referrer_id);
        reviews.push({ ...row,
          risk_reasons: (() => { try { return JSON.parse(row.risk_reasons || '[]'); } catch { return []; } })(),
          signals: signals.map((signal) => ({ ...signal,
            details: (() => { try { return JSON.parse(signal.details || '{}'); } catch { return {}; } })() })) });
      }
      return json(request, 200, { reviews });
    }
    const referralReview = pathname.match(/^\/api\/admin\/power\/referral-reviews\/([^/]+)\/review$/);
    if (method === 'POST' && referralReview) {
      await ctx.requireCap('referrals.manage');
      const decision = String(body.decision || '');
      if (!['approve', 'reject'].includes(decision)) {
        throw httpError(422, 'اختر اعتماد أو رفض مكافأة الدعوة', 'referral_review_decision_invalid');
      }
      const reason = ctx.cleanReason(body);
      const reward = await ctx.db.one('SELECT * FROM referral_rewards WHERE id=?', referralReview[1]);
      if (!reward) throw httpError(404, 'مكافأة الدعوة غير موجودة');
      if (reward.status !== 'pending' || reward.risk_review_status !== 'pending_review') {
        throw httpError(409, 'المكافأة دي مش مستنية مراجعة دلوقتي', 'referral_review_not_pending');
      }
      if ([reward.referrer_id, reward.referred_id].includes(user.id)) {
        throw httpError(403, 'لا يمكنك مراجعة مكافأة دعوة أنت طرف فيها', 'referral_review_self_forbidden');
      }
      if (decision === 'approve') await ctx.assertIncidentOpen('money');
      const stamp = nowIso();
      const results = await ctx.db.batch([
        [`UPDATE referral_rewards
          SET risk_review_status=?, risk_reviewed_by=?, risk_reviewed_at=?,
            risk_review_note=?, updated_at=?
          WHERE id=? AND status='pending' AND risk_review_status='pending_review'`,
          [decision === 'approve' ? 'approved' : 'rejected', user.id, stamp, reason, stamp, reward.id]],
        [`UPDATE account_risk_signals SET status=?, reviewed_by=?, reviewed_at=?, review_note=?
          WHERE user_id=? AND related_user_id=? AND status='open'
            AND EXISTS (SELECT 1 FROM referral_rewards WHERE id=? AND risk_reviewed_by=?
              AND risk_reviewed_at=? AND risk_review_status=?)`,
          [decision === 'approve' ? 'dismissed' : 'confirmed', user.id, stamp, reason,
            reward.referred_id, reward.referrer_id, reward.id, user.id, stamp,
            decision === 'approve' ? 'approved' : 'rejected']],
        ctx.auditStatement(user.id, 'referral', reward.id,
          decision === 'approve' ? 'risk_review_approved' : 'risk_review_rejected',
          { referrerId: reward.referrer_id, referredId: reward.referred_id, reason },
          { sql: 'EXISTS (SELECT 1 FROM referral_rewards WHERE id=? AND risk_reviewed_by=? AND risk_reviewed_at=?)',
            params: [reward.id, user.id, stamp] }),
      ]);
      if (!changesOf(results[0])) {
        throw httpError(409, 'حالة المراجعة اتغيرت؛ حدّث الصفحة', 'referral_review_changed');
      }
      const granted = decision === 'approve' ? await ctx.maybeGrantReferral(reward.referred_id) : false;
      return json(request, 200, { ok: true, decision, granted,
        reward: await ctx.db.one('SELECT * FROM referral_rewards WHERE id=?', reward.id) });
    }
    if (method === 'POST' && pathname === '/api/admin/power/notifications/send') {
      await ctx.requireCap('notifications.send');
      await ctx.assertIncidentOpen('notifications');
      await rateLimit(ctx, request, 'manual-notification', user.id);
      const reason = ctx.cleanReason(body);
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', String(body.userId || ''));
      if (!target || target.deleted_at) throw httpError(404, 'المستخدم غير موجود', 'notification_target_not_found');
      if (target.id === user.id) throw httpError(422, 'لا يمكنك إرسال إشعار يدوي لنفسك', 'notification_target_self');
      if (user.role === 'support' && PRIVILEGED_ROLES.some((role) => [baseRole(target), ...grantedRoles(target)].includes(role))) {
        throw httpError(403, 'خدمة العملاء ترسل للعملاء والكباتن فقط', 'notification_target_privileged');
      }
      const text = boundedTextInput(body.body, 500);
      if (!text || text.trim().length < 3) throw httpError(422, 'اكتب نص الإشعار', 'notification_body_required');
      const notificationId = await ctx.notify(target.id, 'رسالة من خدمة العملاء', text.trim());
      await ctx.audit(user.id, 'notification', notificationId, 'manual_send', { userId: target.id, reason, actorRole: user.role, bodyLength: text.trim().length });
      return json(request, 201, { ok: true, notificationId, userId: target.id });
    }
    if (pathname === '/api/admin/power/incident-switches' && ['GET','POST'].includes(method)) {
      await ctx.requireCap('system.manage');
      if (user.role !== 'developer') throw httpError(403, 'مفاتيح إيقاف الحوادث للمطور فقط', 'incident_switch_developer_only');
      if (method === 'GET') {
        const switches = await ctx.incidentSwitches();
        return json(request, 200, { ok: true, incidentSwitches: switches, switches });
      }
      const name = String(body.name || '');
      if (!INCIDENT_SWITCHES[name]) throw httpError(422, 'مفتاح الإيقاف غير صحيح', 'incident_switch_invalid');
      if (typeof body.paused !== 'boolean') throw httpError(422, 'حدد إيقاف أو تشغيل المفتاح', 'incident_switch_paused_required');
      const reason = ctx.cleanReason(body); const stamp = nowIso();
      const before = await ctx.incidentSwitch(name);
      await ctx.db.batch([
        [`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
          [INCIDENT_SWITCHES[name].key, JSON.stringify({ paused: body.paused, reason }), user.id, stamp]],
        ctx.auditStatement(user.id, 'incident_switch', name, body.paused ? 'paused' : 'resumed',
          { reason, fromPaused: before.paused, toPaused: body.paused, corrupt: before.corrupt }),
      ]);
      const switches = await ctx.incidentSwitches();
      const current = switches.find((item) => item.name === name);
      return json(request, 200, { ok: true, incidentSwitch: current, switch: current, incidentSwitches: switches, switches });
    }
    if (pathname === '/api/admin/power/settings' && ['GET', 'POST'].includes(method)) {
      if (method === 'GET') {
        await ctx.requireCap('settings.view');
        const view = generalSettingsView(await ctx.db.all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"));
        return json(request, 200, { ok: true, settings: view.settings,
          hiddenCount: view.hiddenCount, canManage: await ctx.hasCap('settings.manage') });
      }
      await ctx.requireCap('settings.manage');
      const key = boundedTextInput(body.key, 80) ?? '';
      if (!/^[a-z0-9_.-]+$/i.test(key) || key.startsWith('reverse:') || key.startsWith('search:') || key.startsWith('nominatim:')) throw httpError(422, 'اسم الإعداد غير صحيح');
      if (Object.values(INCIDENT_SWITCHES).some((item) => item.key === key))
        throw httpError(403, 'مفاتيح إيقاف الحوادث للمطور فقط من مسارها المخصص', 'incident_switch_developer_only');
      if (key.startsWith('incident.kill.')) await ctx.requireCap('system.manage');
      const valueError = validateGeneralSettingValue(key, body.value ?? null);
      if (valueError) throw httpError(422, valueError, 'setting_value_invalid');
      const settingValue = JSON.stringify(body.value ?? null);
      if (settingValue.length > 4096) throw httpError(422, 'قيمة الإعداد كبيرة جدًا');
      const reason = ctx.cleanReason(body);
      const beforeRow = await ctx.db.one('SELECT value FROM system_settings WHERE key=?', key);
      const auditValue = (raw) => raw === null || raw === undefined ? null
        : (String(raw).length <= 500 ? String(raw) : { truncated: true, length: String(raw).length });
      await ctx.db.batch([
        [`INSERT INTO system_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
          [key, settingValue, user.id, nowIso()]],
        ctx.auditStatement(user.id, 'system_setting', key, 'updated',
          { reason, actorRole: user.role, before: auditValue(beforeRow?.value ?? null), after: auditValue(settingValue) }),
      ]);
      const view = generalSettingsView(await ctx.db.all("SELECT * FROM system_settings WHERE key NOT LIKE 'reverse:%' AND key NOT LIKE 'search:%' AND key NOT LIKE 'privacy:%' AND key NOT LIKE 'incident.kill.%' AND key NOT IN ('nominatim:gate','nominatim:last_call') ORDER BY key"));
      return json(request, 200, { ok: true, settings: view.settings, hiddenCount: view.hiddenCount });
    }
    throw httpError(404, 'المسار غير موجود');
  }
  if (pathname.startsWith('/api/admin/')) {
    ctx.requireRole(PRIVILEGED_ROLES);
    await rateLimit(ctx, request, 'admin', user.id);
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
    await ctx.requireCap(capNeeded);
    const multiRoleGrant = pathname.match(/^\/api\/admin\/users\/([^/]+)\/multi-role$/);
    if (method === 'POST' && multiRoleGrant) {
      if (!['admin','developer'].includes(user.role)) throw httpError(403, 'منح الأدوار للإدارة والمطور فقط');
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', multiRoleGrant[1]);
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
        await ctx.audit(user.id, 'user', target.id, 'mode_self_grant_denied', { roles, actorRole: user.role });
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
      const statements = [];
      if (enabled) {
        statements.push(['UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=?, active_role=? WHERE id=?',
          [JSON.stringify(roles), expiryPlan, nextActiveRole, target.id]]);
        if (roles.includes('captain')) {
          statements.push(['INSERT OR IGNORE INTO point_wallets VALUES(?,0)', [target.id]]);
          statements.push(["UPDATE users SET verification_status='pending' WHERE id=? AND verification_status='not_required'", [target.id]]);
        }
      } else {
        statements.push(['UPDATE users SET multi_role_enabled=0, granted_roles=NULL, granted_role_expiries=NULL, active_role=NULL WHERE id=?', [target.id]]);
      }
      if (removedRoles.length) statements.push(['DELETE FROM sessions WHERE user_id=?', [target.id]]);
      statements.push(['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)',
        [newId('aud'), user.id, 'user', target.id, enabled ? 'multi_role_granted' : 'multi_role_revoked',
          JSON.stringify(sanitizeMetadata({ actorRole: user.role, reason: String(body.reason || '').trim().slice(0, 300) || null, before: { roles: grantedRoles(target), activeRole: target.active_role || baseRole(target) }, roles: enabled ? roles : [], roleExpiresAt: expiryPlan ? JSON.parse(expiryPlan) : null })), nowIso()]]);
      if (target.id !== user.id) statements.push(...await ctx.notifyStatements(target.id, 'تحديث على حسابك',
        enabled ? 'اتغيرت أوضاع حسابك المتاحة.' : 'اتلغت أوضاع حسابك الإضافية.'));
      await ctx.db.batch(statements);
      return json(request, 200, {
        user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', target.id)),
      });
    }
    const adminExport = pathname.match(/^\/api\/admin\/export\/(orders|users|ledger|complaints)\.csv$/);
    if (method === 'GET' && adminExport) {
      await rateLimit(ctx, request, 'admin-export', `${user.id}:${adminExport[1]}`);
      if (adminExport[1] === 'ledger') {
        // Legacy ledger export: same keyset cursor + completeness contract
        // as /api/admin/power/accounting/export.csv, never a silent cut.
        const { filters, rows, pagination } = await ctx.accountingLedgerPage(url, { defaultLimit: 5000, maxLimit: 5000 });
        const generatedAt = nowIso();
        await ctx.audit(user.id, 'export', 'ledger', 'csv_exported', { rows: rows.length, filters,
          cursor: pagination.cursor, nextCursor: pagination.nextCursor, isComplete: pagination.isComplete });
        const headers = { ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="ingobia-ledger.csv"', 'Cache-Control': 'no-store',
          'X-Accounting-Export-Generated-At': generatedAt, 'X-Accounting-Export-Row-Count': String(rows.length),
          'X-Accounting-Export-Is-Complete': String(pagination.isComplete),
          'Access-Control-Expose-Headers': 'X-Accounting-Export-Generated-At,X-Accounting-Export-Row-Count,X-Accounting-Export-Is-Complete,X-Accounting-Export-Next-Cursor' };
        if (pagination.nextCursor) headers['X-Accounting-Export-Next-Cursor'] = pagination.nextCursor;
        return new Response(`\ufeff${ctx.toCsv(rows, ['id','user_id','order_id','type','amount','reference','created_at'])}`, { status: 200, headers });
      }
      const datasets = {
        orders: ['SELECT id,customer_id,captain_id,type,status,purchase_estimate,proposed_fare,final_fare,platform_fee,created_at,completed_at FROM orders ORDER BY created_at DESC LIMIT 5001', ['id','customer_id','captain_id','type','status','purchase_estimate','proposed_fare','final_fare','platform_fee','created_at','completed_at']],
        users: ['SELECT id,role,active_role,multi_role_enabled,granted_roles,granted_role_expiries,name,phone,email,status,verification_status,vehicle_type,vehicle_plate,fee_exempt_orders,created_at FROM users ORDER BY created_at DESC LIMIT 5001', ['id','role','active_role','multi_role_enabled','granted_roles','granted_role_expiries','name','phone','email','status','verification_status','vehicle_type','vehicle_plate','fee_exempt_orders','created_at']],
        complaints: ['SELECT id,order_id,reporter_id,against_id,category,details,status,resolution_note,resolution_outcome,created_at,updated_at,resolved_at FROM complaints ORDER BY created_at DESC LIMIT 5001', ['id','order_id','reporter_id','against_id','category','details','status','resolution_note','resolution_outcome','created_at','updated_at','resolved_at']],
      };
      const [sql, columns] = datasets[adminExport[1]];
      const fetched = await ctx.db.all(sql);
      const truncated = fetched.length > 5000;
      const rows = truncated ? fetched.slice(0, 5000) : fetched;
      await ctx.audit(user.id, 'export', adminExport[1], 'csv_exported', { rows: rows.length, truncated, limit: 5000 });
      return new Response(`\ufeff${ctx.toCsv(rows, columns)}`, { status: 200, headers: {
        ...corsHeaders(request, env), 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ingobia-${adminExport[1]}.csv"`, 'Cache-Control': 'no-store',
        'X-Export-Row-Count': String(rows.length), 'X-Export-Limit': '5000',
        'X-Export-Truncated': String(truncated), 'X-Export-Is-Complete': String(!truncated),
        'Access-Control-Expose-Headers': 'X-Export-Row-Count,X-Export-Limit,X-Export-Truncated,X-Export-Is-Complete',
      } });
    }

    if (pathname === '/api/admin/coupons' || /^\/api\/admin\/coupons\/[^/]+$/.test(pathname)) {
      if (!['admin','developer'].includes(user.role)) throw httpError(403, 'إدارة الكوبونات للمدير والمطور فقط');
      const couponId = pathname.split('/')[4] || null;
      if (method === 'GET' && !couponId) return json(request, 200, { coupons: (await ctx.db.all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200')).map((c) => ctx.couponView(c)) });
      if (method === 'POST' && !couponId) {
        await ctx.assertIncidentOpen('coupons');
        const input = ctx.couponInput(body); const newCouponId = newId('coupon');
        try { await ctx.db.batch([
          ['INSERT INTO coupons VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [newCouponId, input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, 0, user.id, nowIso(), nowIso()]],
          ['INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)', [newId('aud'), user.id, 'coupon', newCouponId, 'created', JSON.stringify(sanitizeMetadata({ coupon: input.code, actorRole: user.role, after: input })), nowIso()]],
        ]); } catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
        return json(request, 201, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', newCouponId)) });
      }
      const existing = couponId ? await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId) : null;
      if (!existing) throw httpError(404, 'الكوبون غير موجود');
      if (method === 'PATCH') {
        const input = ctx.couponInput(body, existing);
        if (input.active) await ctx.assertIncidentOpen('coupons');
        if (input.maxRedemptions !== null && input.maxRedemptions < existing.redemption_count) throw httpError(422, 'الحد الأقصى أقل من مرات الاستخدام الحالية');
      if (existing.redemption_count > 0 && (input.code !== existing.code || input.audience !== existing.audience
        || input.rewardType !== existing.reward_type || Number(input.amount) !== Number(existing.amount)
        || input.perUserLimit > existing.per_user_limit
        || (existing.max_redemptions !== null && (input.maxRedemptions === null || input.maxRedemptions > existing.max_redemptions))))
        throw httpError(409, 'الكوبون استُخدم بالفعل؛ لا يمكن رفع قيمته أو حدوده، يمكن إيقافه أو تقليل حدوده فقط', 'coupon_economic_fields_frozen');
        let patchResults;
        try { patchResults = await ctx.db.batch([
          // CAS: a redemption (or another edit) between read and write
          // must lose with 409, never raise a used coupon's limits.
          ['UPDATE coupons SET code=?,title=?,audience=?,reward_type=?,amount=?,max_redemptions=?,per_user_limit=?,starts_at=?,expires_at=?,active=?,updated_at=? WHERE id=? AND redemption_count=? AND updated_at=?',
            [input.code, input.title, input.audience, input.rewardType, input.amount, input.maxRedemptions, input.perUserLimit, input.startsAt, input.expiresAt, input.active, nowIso(), couponId, existing.redemption_count, existing.updated_at]],
          ctx.auditStatement(user.id, 'coupon', couponId, 'updated',
            { coupon: existing.code, actorRole: user.role, before: ctx.couponView(existing), after: input, redemptionCount: existing.redemption_count },
            { sql: 'EXISTS (SELECT 1 FROM coupons WHERE id=? AND code=? AND redemption_count=?)', params: [couponId, input.code, existing.redemption_count] }),
        ]); } catch (e) { if (String(e.message).includes('UNIQUE')) throw httpError(409, 'كود الكوبون مستخدم قبل كده'); throw e; }
        if (!changesOf(patchResults[0])) throw httpError(409, 'الكوبون اتغير أو اتستخدم أثناء التعديل؛ حدّث وحاول تاني', 'coupon_changed');
        return json(request, 200, { coupon: ctx.couponView(await ctx.db.one('SELECT * FROM coupons WHERE id=?', couponId)) });
      }
      if (method === 'DELETE') {
        const deleteResults = await ctx.db.batch([
          existing.redemption_count > 0
            ? ['UPDATE coupons SET active=0, updated_at=? WHERE id=? AND redemption_count=?', [nowIso(), couponId, existing.redemption_count]]
            : ['DELETE FROM coupons WHERE id=? AND redemption_count=0', [couponId]],
          ctx.auditStatement(user.id, 'coupon', couponId, existing.redemption_count > 0 ? 'deactivated' : 'deleted',
            { coupon: existing.code, actorRole: user.role, before: ctx.couponView(existing) },
            existing.redemption_count > 0
              ? { sql: 'EXISTS (SELECT 1 FROM coupons WHERE id=? AND active=0)', params: [couponId] }
              : { sql: 'NOT EXISTS (SELECT 1 FROM coupons WHERE id=?)', params: [couponId] }),
        ]);
        if (!changesOf(deleteResults[0])) throw httpError(409, 'الكوبون اتستخدم أثناء الحذف؛ حدّث وحاول تاني', 'coupon_changed');
        return json(request, 200, { ok: true, deactivated: existing.redemption_count > 0 });
      }
      throw httpError(405, 'طريقة غير مدعومة');
    }
    if (method === 'GET' && pathname === '/api/admin/dashboard') {
      const ordersPage = pageParams(url, { limitParam: 'ordersLimit', cursorParam: 'ordersCursor' });
      const usersPage = pageParams(url, { limitParam: 'usersLimit', cursorParam: 'usersCursor' });
      // Section-scoped (Node parity): home/overview summary-only, lists
      // behind their own paginated sections; unscoped = legacy full.
      const dashSection = url.searchParams.get('section');
      if (dashSection && !ADMIN_DASHBOARD_SECTIONS.includes(dashSection)) {
        throw httpError(422, 'قسم الإدارة غير صحيح', 'invalid_admin_section');
      }
      const dashCaps = new Set(await ctx.capabilitiesFor(user));
      const redactStats = (stats) => {
        if (!dashCaps.has('accounting.view')) delete stats.platformFees;
        if (!dashCaps.has('points.manage') || user.role === 'support') delete stats.pendingPointPurchases;
        return stats;
      };
      if (dashSection === 'home' || dashSection === 'overview') {
        return json(request, 200, { section: dashSection,
          stats: redactStats(await ctx.dashboardStats(dashSection)), pagination: {} });
      }
      if (dashSection && !['users', 'orders'].includes(dashSection)) {
        return json(request, 200, await ctx.dashboardListSection(dashSection, url, user));
      }
      // users/orders: full DTO needs the full capability, limited DTO the
      // limited one; neither means forbidden — accounting.view (or any
      // other grant) never substitutes (Node parity).
      if (dashSection === 'users' && !dashCaps.has('users.view') && !dashCaps.has('users.view_limited')) {
        throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden');
      }
      if (dashSection === 'orders' && !dashCaps.has('orders.view') && !dashCaps.has('orders.view_limited')) {
        throw httpError(403, 'القسم ده مش متاح لصلاحيات حسابك', 'dashboard_section_forbidden');
      }
      if (dashSection) {
        const payload = { section: dashSection, stats: {}, pagination: {} };
        if (dashSection === 'users') {
          const rows = await ctx.db.all(`SELECT * FROM users ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
            ORDER BY created_at DESC, id DESC LIMIT ?`,
            ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1);
          const sliced = pageSlice(rows, usersPage.limit, (u) => [u.created_at, u.id]);
          payload.users = await Promise.all(sliced.page.map((u) => ctx.actorUserView(user, u, { list: true })));
          payload.pagination = { users: sliced.pagination };
        } else {
          // Support scope (Node parity): without orders.view, support
          // sees only orders linked to its visible complaints
          // (assigned to it, or unassigned and open), never every
          // order in a limited DTO. Admin/developer with orders.view
          // keep the full list.
          const supportOrdersScope = user.role === 'support' && !dashCaps.has('orders.view');
          const rows = supportOrdersScope
            ? (dashCaps.has('complaints.view') ? await ctx.db.all(`SELECT * FROM orders
                WHERE id IN (SELECT order_id FROM complaints WHERE order_id IS NOT NULL
                  AND (assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing'))))
                ${ordersPage.cursor ? 'AND (created_at<? OR (created_at=? AND id<?))' : ''}
                ORDER BY created_at DESC, id DESC LIMIT ?`,
                user.id,
                ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1) : [])
            : await ctx.db.all(`SELECT * FROM orders ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
            ORDER BY created_at DESC, id DESC LIMIT ?`,
            ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1);
          const sliced = pageSlice(rows, ordersPage.limit, (o) => [o.created_at, o.id]);
          payload.orders = dashCaps.has('orders.view')
            ? await ctx.orderListViews(sliced.page, user)
            : sliced.page.map((o) => ctx.supportOrderView(o));
          payload.pagination = { orders: sliced.pagination };
        }
        return json(request, 200, payload);
      }
      const [
        userRows, orderRows, complaints, fraudFlags, safetyViolations, pointPurchases, audit, ledger,
      ] = await Promise.all([
        ctx.db.all(`SELECT * FROM users ${usersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(usersPage.cursor ? [usersPage.cursor[0], usersPage.cursor[0], usersPage.cursor[1]] : []), usersPage.limit + 1),
        ctx.db.all(`SELECT * FROM orders ${ordersPage.cursor ? 'WHERE (created_at<? OR (created_at=? AND id<?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
          ...(ordersPage.cursor ? [ordersPage.cursor[0], ordersPage.cursor[0], ordersPage.cursor[1]] : []), ordersPage.limit + 1),
        ctx.db.all("SELECT * FROM complaints ORDER BY CASE WHEN status IN ('open','reviewing') THEN 0 ELSE 1 END, COALESCE(sla_due_at,created_at) ASC LIMIT 100"),
        ctx.db.all('SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM safety_violations ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM point_purchases ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT * FROM ledger ORDER BY created_at DESC LIMIT 100'),
      ]);
      const [providerEvents, phoneVerificationChallenges, notificationDeliveries] = await Promise.all([
        ctx.db.all('SELECT id,provider,event_id,event_type,entity_type,entity_id,status,received_at,processed_at FROM provider_events ORDER BY received_at DESC LIMIT 100'),
        ctx.db.all('SELECT id,user_id,phone_e164,provider,status,attempts,max_attempts,expires_at,verified_at,created_at FROM phone_verification_challenges ORDER BY created_at DESC LIMIT 100'),
        ctx.db.all('SELECT id,notification_id,user_id,device_id,channel,status,attempts,next_attempt_at,last_error,created_at,updated_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 100'),
      ]);
      await ctx.expireCaptainDocuments();
      const captainDocumentRows = await ctx.db.all(`SELECT id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,status,
        review_note,reviewed_by,reviewed_at,expires_at,superseded_at,image_width,image_height,image_destroyed_at,image_destroyed_reason,uploaded_by,submission_source,created_at,updated_at,
        EXISTS (SELECT 1 FROM captain_documents other WHERE other.sha256=captain_documents.sha256
          AND other.captain_id<>captain_documents.captain_id
          AND other.status NOT IN ('superseded','expired')) AS duplicate_across_accounts
        FROM captain_documents ORDER BY created_at DESC,id DESC LIMIT 100`);
      const trustIncidentRows = await ctx.db.all("SELECT * FROM trust_incidents ORDER BY CASE WHEN status IN ('reported','under_review') THEN 0 ELSE 1 END, created_at DESC LIMIT 100");
      const usersSlice = pageSlice(userRows, usersPage.limit, (u) => [u.created_at, u.id]);
      const ordersSlice = pageSlice(orderRows, ordersPage.limit, (o) => [o.created_at, o.id]);
      const dashboardPayload = {
        stats: redactStats(await ctx.dashboardStats('overview')),
        users: (dashCaps.has('users.view') || dashCaps.has('users.view_limited'))
          ? await Promise.all(usersSlice.page.map((row) => ctx.actorUserView(user, row, { list: true }))) : [],
        orders: dashCaps.has('orders.view')
          ? await ctx.orderListViews(ordersSlice.page, user)
          : dashCaps.has('orders.view_limited') ? ordersSlice.page.map((row) => ctx.supportOrderView(row)) : [],
        pagination: { users: usersSlice.pagination, orders: ordersSlice.pagination },
        complaints: complaints.map(c=>ctx.complaintView(c)), captainDocuments: captainDocumentRows.map(d=>ctx.captainDocumentView(d)),
        trustIncidents: trustIncidentRows.map((row) => ctx.trustIncidentView(row)),
        fraudFlags,
        safetyViolations,
        pointPurchases: pointPurchases.map((row) => ctx.purchaseView(row)),
        providers: ctx.providers,
        providerEvents,
        phoneVerificationChallenges,
        notificationDeliveries,
        feeTiers: await ctx.feeTiers(), coupons: (await ctx.db.all('SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200')).map((c) => ctx.couponView(c)),
        audit,
        ledger,
      };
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
        const visibleComplaints = dashCaps.has('complaints.view')
          ? await ctx.db.all("SELECT * FROM complaints WHERE assigned_to=? OR (assigned_to IS NULL AND status IN ('open','reviewing')) ORDER BY COALESCE(sla_due_at,created_at) ASC LIMIT 100", user.id) : [];
        dashboardPayload.complaints = visibleComplaints.map((c) => ctx.supportComplaintView(c));
        if (!dashCaps.has('orders.view')) {
          const orderIds = [...new Set(visibleComplaints.map((c) => c.order_id).filter(Boolean))];
          dashboardPayload.orders = dashCaps.has('orders.view_limited') && orderIds.length
            ? (await ctx.db.all(`SELECT * FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')})`, ...orderIds)).map((o) => ctx.supportOrderView(o)) : [];
        }
        if (!dashCaps.has('users.view')) {
          const partyIds = [...new Set(visibleComplaints.flatMap((c) => [c.reporter_id, c.against_id]).filter(Boolean))];
          dashboardPayload.users = dashCaps.has('users.view_limited') && partyIds.length
            ? (await ctx.db.all(`SELECT * FROM users WHERE id IN (${partyIds.map(() => '?').join(',')})`, ...partyIds)).map((u) => ctx.supportUserView(u)) : [];
        }
        dashboardPayload.pagination = {};
      } else if (!dashCaps.has('complaints.view')) {
        delete dashboardPayload.complaints;
      }
      if (!dashCaps.has('users.view') && !dashCaps.has('users.view_limited')) delete dashboardPayload.users;
      if (!dashCaps.has('orders.view') && !dashCaps.has('orders.view_limited')) delete dashboardPayload.orders;
      return json(request, 200, dashboardPayload);
    }

    const adminUser = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(verify|reject-verification|request-verification-changes|suspend|activate|lift-order-suspension|lift-trust-probation)$/);
    if (method === 'POST' && adminUser) {
      const [, userId, action] = adminUser;
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      if (['verify','reject-verification','request-verification-changes'].includes(action)) {
        if (target.id === user.id) { const e=httpError(403,'لا يمكن مراجعة تحقق حسابك بنفسك'); e.code='self_review_forbidden'; throw e; }
        if (!hasGrantedRole(target, 'captain')) throw httpError(422, 'التحقق للكباتن فقط');
        if (target.verification_status !== 'pending') throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
        if (action === 'verify') await ctx.assertCaptainDocumentsApproved(target);
        const note = String(body.note || '').trim().slice(0, 500);
        if (action !== 'verify' && note.length < 3) throw httpError(422, 'اكتب سبب الرفض أو التعديل المطلوب');
        const next = action === 'verify' ? 'verified' : action === 'reject-verification' ? 'rejected' : 'changes_requested';
        const reviewedAt = nowIso();
        const guard = next === 'verified' ? ctx.captainDocumentsApprovedCondition(target, reviewedAt) : null;
        const changed = await ctx.db.run(
          `UPDATE users SET verification_status=?, verification_note=?, verification_reviewed_at=?, verification_reviewed_by=?
           WHERE id=? AND verification_status='pending'${guard ? ` AND ${guard.sql}` : ''}`,
          next, note || null, reviewedAt, user.id, userId, ...(guard ? guard.params : []));
        if (!changesOf(changed)) {
          // A required document was replaced/expired between the
          // pre-check and this atomic update (or the request moved):
          // re-assert so the precise incomplete error surfaces.
          if (next === 'verified') await ctx.assertCaptainDocumentsApproved(target);
          throw httpError(409, 'لا يوجد طلب تحقق بانتظار المراجعة');
        }
        if (next !== 'verified') await ctx.invalidatePendingCaptainOffers(userId);
        await ctx.notify(userId, next === 'verified' ? 'تم اعتماد حسابك ككابتن' : next === 'rejected' ? 'لم يتم اعتماد التحقق' : 'مطلوب تعديل بيانات التحقق', note || 'يمكنك الآن استقبال الطلبات.');
        if (next === 'verified') await ctx.maybeGrantReferral(userId);
      }
      if (['suspend','activate','lift-order-suspension','lift-trust-probation'].includes(action)) {
        await ctx.assertUserDisciplineAllowed(user, target, action, body);
      }
      if (action === 'suspend') {
        if (ctx.privilegedRolesOf(target).length) {
          throw httpError(422, 'لا يمكن إيقاف حساب له صلاحيات إدارية من هنا');
        }
        const reason = ctx.cleanReason(body);
        if (body.durationHours !== undefined && body.durationHours !== null
          && (typeof body.durationHours !== 'number' || !Number.isFinite(body.durationHours)
            || body.durationHours <= 0 || body.durationHours > 24 * 365))
          throw httpError(422, 'مدة الإيقاف غير صحيحة', 'ban_duration_invalid');
        const banUntil = body.durationHours
          ? new Date(Date.now() + body.durationHours * 3600 * 1000).toISOString() : null;
        await ctx.db.batch([
          ["UPDATE users SET status='suspended', ban_until=?, ban_reason=?, closed_at=NULL WHERE id=? AND role<>'admin'", [banUntil, reason, userId]],
          ['DELETE FROM sessions WHERE user_id=?', [userId]],
          ...await ctx.notifyStatements(userId, 'إيقاف الحساب', `${reason}. يمكنك الاعتراض من خدمة العملاء.`),
        ]);
      }
      if (action === 'activate') {
        const changed = await ctx.db.run("UPDATE users SET status='active', ban_until=NULL, ban_reason=NULL, closed_at=NULL WHERE id=? AND status IN ('suspended','closed') AND deleted_at IS NULL", userId);
        if (!changesOf(changed)) throw httpError(409, 'الحساب ده مش مؤهل للتفعيل؛ الحساب المحذوف لا يرجع', 'account_not_reactivatable');
      }
      if (action === 'lift-order-suspension') {
        await ctx.db.run('UPDATE users SET order_suspended_until=NULL, suspension_reason=NULL, trust_order_suspended_until=NULL, trust_order_suspension_reason=NULL WHERE id=?', userId);
      }
      if (action === 'lift-trust-probation') {
        const note = String(body.note || '').trim().slice(0, 500);
        if (note.length < 3) throw httpError(422, 'اكتب سبب رفع المتابعة');
        // One batch: clear proven incidents, then SQL recompute clears
        // probation AND the trust order suspension; an independent
        // safety/admin suspension stays untouched.
        await ctx.db.batch([
          ["UPDATE trust_incidents SET probation_until=NULL, restriction='none', updated_at=? WHERE user_id=? AND status='proven'", [nowIso(), userId]],
          ctx.trustUserRecomputeStatement(userId),
          ...await ctx.notifyStatements(userId, 'تم رفع متابعة الثقة', note),
        ]);
      }
      await ctx.audit(user.id, 'user', userId, `admin_${action}`, { note: String(body.note || '').trim().slice(0, 500) || null });
      return json(request, 200, {
        user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', userId)),
      });
    }


    const adminPhone = pathname.match(/^\/api\/admin\/users\/([^/]+)\/phone-verification\/(confirm|reject)$/);
    if (method === 'POST' && adminPhone) {
      const [, userId, action] = adminPhone;
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', userId);
      if (!target) throw httpError(404, 'المستخدم غير موجود');
      const note = String(body.note || '').trim().slice(0, 500);
      if (note.length < 3) throw httpError(422, 'اكتب سبب التأكيد أو الرفض اليدوي');
      // C-08 (Node parity): manual confirm/reject is bound to one open
      // challenge owned by the target; the confirmed number is the
      // challenge's number only, never an arbitrary body.phone.
      const challenge = body.challengeId
        ? await ctx.db.one('SELECT * FROM phone_verification_challenges WHERE id=? AND user_id=?',
          String(body.challengeId), userId)
        : await ctx.db.one(`SELECT * FROM phone_verification_challenges WHERE user_id=?
            AND status IN ('pending','pending_provider') ORDER BY created_at DESC,id DESC LIMIT 1`, userId);
      if (!challenge || !['pending', 'pending_provider'].includes(challenge.status)
        || Date.parse(challenge.expires_at) <= Date.now()) {
        throw httpError(409, 'لا يوجد طلب تحقق هاتف مفتوح مرتبط بهذا الحساب', 'phone_challenge_required');
      }
      if (body.phone && normalizeEgyptPhone(body.phone) !== challenge.phone_e164) {
        throw httpError(422, 'الرقم لا يطابق طلب التحقق المفتوح', 'phone_challenge_mismatch');
      }
      const phoneE164 = challenge.phone_e164;
      const stamp = nowIso();
      if (action === 'confirm') {
        await ctx.assertIdentityNotRestricted('phone', phoneE164);
        const guard = ctx.phoneUniquenessGuard(phoneE164, userId);
        const confirmResults = await ctx.db.batch([
          [`UPDATE users SET phone=?, phone_verified_at=?, phone_verification_status='verified'
            WHERE id=?${guard.sql}
              AND EXISTS (SELECT 1 FROM phone_verification_challenges
                WHERE id=? AND user_id=? AND status IN ('pending','pending_provider'))`,
            [phoneE164, stamp, userId, ...guard.params, challenge.id, userId]],
          [`UPDATE phone_verification_challenges SET status='verified', verified_at=?, updated_at=?
            WHERE id=? AND user_id=? AND status IN ('pending','pending_provider')
              AND EXISTS (SELECT 1 FROM users WHERE id=? AND phone=? AND phone_verified_at=?)`,
            [stamp, stamp, challenge.id, userId, userId, phoneE164, stamp]],
          [`UPDATE phone_verification_challenges SET status='expired', updated_at=?
            WHERE user_id=? AND id<>? AND status IN ('pending','pending_provider')
              AND EXISTS (SELECT 1 FROM phone_verification_challenges WHERE id=? AND status='verified')`,
            [stamp, userId, challenge.id, challenge.id]],
        ]);
        if (!changesOf(confirmResults[0])) throw httpError(409, 'رقم الهاتف مسجل بالفعل');
      } else {
        const variants = accountPhoneVariants(phoneE164);
        const rejectResults = await ctx.db.batch([
          [`UPDATE phone_verification_challenges SET status='failed', updated_at=?
            WHERE id=? AND user_id=? AND status IN ('pending','pending_provider')`,
            [stamp, challenge.id, userId]],
          // Only un-verify when the rejected number is the current one.
          [`UPDATE users SET phone_verified_at=NULL, phone_verification_status='failed'
            WHERE id=? AND phone IN (${variants.map(() => '?').join(',')})
              AND EXISTS (SELECT 1 FROM phone_verification_challenges
                WHERE id=? AND status='failed' AND updated_at=?)`,
            [userId, ...variants, challenge.id, stamp]],
        ]);
        if (!changesOf(rejectResults[0])) {
          throw httpError(409, 'طلب التحقق لم يعد مفتوحًا', 'phone_challenge_not_pending');
        }
      }
      await ctx.audit(user.id, 'phone_verification', userId, `admin_${action}`,
        { note, method: 'manual_admin_fallback', challengeId: challenge.id });
      await ctx.notify(userId, action === 'confirm' ? 'تم توثيق رقم هاتفك' : 'لم يتم توثيق رقم هاتفك', note);
      return json(request, 200, { user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', userId)) });
    }

    const adminPurchase = pathname.match(/^\/api\/admin\/point-purchases\/([^/]+)\/(confirm|reject|fail|expire|refund|dispute|resolve)$/);
    if (method === 'POST' && adminPurchase) {
      if (user.role === 'support') throw httpError(403, 'مراجعة شراء النقاط واستردادها للمدير والمطور فقط', 'support_purchase_review_forbidden');
      const [, purchaseId, action] = adminPurchase;
      await ctx.expirePointPurchases(purchaseId);
      const purchase = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
      if (!purchase) throw httpError(404, 'طلب الشراء غير موجود');
      if (purchase.captain_id === user.id) {
        throw httpError(403, 'لا يمكنك تأكيد أو مراجعة شراء نقاطك بنفسك', 'self_purchase_review_forbidden');
      }
      if ((action === 'confirm' && purchase.status !== 'confirmed')
        || (action === 'refund' && purchase.status !== 'refunded')) await ctx.assertIncidentOpen('money');
      const note = String(body.note || '').trim().slice(0, 500);
      const reference = body.transferReference || body.paymentReference || null;
      let changed = false;
      if (action === 'confirm') {
        if (purchase.status === 'confirmed') {
          const transferReference = ctx.cleanPurchaseReference(reference);
          if (!ctx.validPurchaseReference(transferReference)) throw httpError(422, 'مرجع التحويل مطلوب لتأكيد الشراء يدويًا', 'transfer_reference_required');
          if (purchase.transfer_reference && purchase.transfer_reference !== transferReference) throw httpError(409, 'مرجع التحويل لا يطابق التأكيد السابق', 'transfer_reference_mismatch');
        } else changed = await ctx.confirmPointPurchase(purchase, user.id, 'manual_admin_fallback', reference);
      } else {
        if (['reject', 'fail', 'dispute', 'refund', 'resolve'].includes(action) && note.length < 3) {
          throw httpError(422, 'اكتب سبب الإجراء', 'purchase_action_reason_required');
        }
        changed = (await ctx.transitionPointPurchase(purchase, user.id, action, { reason: note, reference })).changed;
      }
      const after = await ctx.db.one('SELECT * FROM point_purchases WHERE id=?', purchaseId);
      if (changed) await ctx.audit(user.id, 'point_purchase', purchaseId, `admin_${action}`, {
        captainId: purchase.captain_id, points: purchase.points, amount: purchase.amount,
        fromStatus: purchase.status, toStatus: after?.status || null,
        effect: action === 'refund' ? 'claws_back_unused_points_holds_spent_and_records_refund_ledger'
          : action === 'dispute' && purchase.confirmed_at ? 'claws_back_unused_points_and_holds_spent'
          : action === 'resolve' ? 'recredits_clawed_points_and_clears_hold'
          : action === 'confirm' ? 'credits_points_once' : 'changes_purchase_status_without_crediting_points',
        clawedPoints: after?.clawed_points ?? null, heldPoints: after?.held_points ?? null,
        method: 'manual_admin_fallback', note: note || null,
      });
      return json(request, 200, { purchase: ctx.purchaseView(after) });
    }

    if (method === 'POST' && pathname === '/api/admin/fee-tiers') {
      if (user.role === 'support') throw httpError(403, 'شرائح رسوم المنصة للمدير والمطور فقط', 'support_fee_tiers_forbidden');
      await ctx.assertIncidentOpen('money');
      const reason = ctx.cleanReason(body);
      const minFare = money(body.minFare);
      const maxFare = body.maxFare === null || body.maxFare === '' || body.maxFare === undefined
        ? null : money(body.maxFare);
      const fee = money(body.fee);
      if (minFare === null || fee === null || !Number.isInteger(fee) || minFare < MIN_CAPTAIN_FARE || fee < 0
        || fee > minFare || minFare > MAX_FARE_EGP
        || (maxFare !== null && (maxFare < minFare || maxFare > MAX_FARE_EGP))) {
        throw httpError(422, 'بيانات شريحة الرسوم غير صحيحة');
      }
      const tiers = await ctx.feeTiers();
      const overlap = tiers.some(
        (t) => minFare <= (t.maxFare ?? Infinity) && (maxFare ?? Infinity) >= t.minFare,
      );
      if (overlap) throw httpError(409, 'الشريحة تتداخل مع شريحة نشطة');
      const tierId = newId('tier');
      await ctx.db.run(
        'INSERT INTO fee_tiers VALUES(?,?,?,?,1,?,?)',
        tierId, minFare, maxFare, fee, user.id, nowIso(),
      );
      ctx._feeTiers = null;
      await ctx.audit(user.id, 'fee_tier', tierId, 'created', { reason, minFare, maxFare, fee,
        fromStatus: null, toStatus: 'active', effect: 'applies_to_future_accepted_orders_only' });
      return json(request, 201, { feeTiers: await ctx.feeTiers() });
    }

    const adminFeeTier = pathname.match(/^\/api\/admin\/fee-tiers\/([^/]+)\/deactivate$/);
    if (method === 'POST' && adminFeeTier) {
      if (user.role === 'support') throw httpError(403, 'شرائح رسوم المنصة للمدير والمطور فقط', 'support_fee_tiers_forbidden');
      const reason = ctx.cleanReason(body);
      const tier = await ctx.db.one('SELECT * FROM fee_tiers WHERE id=? AND active=1', adminFeeTier[1]);
      if (!tier) throw httpError(404, 'شريحة الرسوم غير موجودة أو غير نشطة');
      const changed = await ctx.db.run('UPDATE fee_tiers SET active=0 WHERE id=? AND active=1', tier.id);
      if (!changesOf(changed)) throw httpError(409, 'حالة شريحة الرسوم اتغيرت؛ حدّث الصفحة', 'fee_tier_changed');
      ctx._feeTiers = null;
      await ctx.audit(user.id, 'fee_tier', tier.id, 'deactivated', { reason, minFare: tier.min_fare, maxFare: tier.max_fare, fee: tier.fee,
        fromStatus: 'active', toStatus: 'inactive', effect: 'future_orders_in_range_need_another_tier' });
      return json(request, 200, { feeTiers: await ctx.feeTiers() });
    }


    // Ahmed 2027-01-02: developer/admin/support upload captain documents
    // from their panel, however he sent them outside the system;
    // activation still needs every
    // required document approved + قبول وتعيين. Mirrors Node.
    const adminCaptainDocuments=pathname.match(/^\/api\/admin\/users\/([^/]+)\/documents$/);
    if(adminCaptainDocuments&&method==='POST'){
      const target=await ctx.db.one('SELECT * FROM users WHERE id=?',adminCaptainDocuments[1]);
      if(!target)throw httpError(404,'الكابتن غير موجود');
      if(target.id===user.id){const e=httpError(403,'ارفع مستنداتك من حسابك ككابتن، مش من لوحة الفريق');e.code='self_document_upload_forbidden';throw e;}
      if(!hasGrantedRole(target,'captain')||target.deleted_at||target.status==='deleted')throw httpError(422,'الحساب ده مش كابتن','document_target_not_captain');
      if(!ctx.captainDocumentUploadsEnabled()){const e=httpError(503,'رفع صور المستندات غير مفعل بعد');e.code='document_uploads_not_enabled';throw e;}
      const source='staff';
      const visibility=body.profilePhotoVisibility===undefined?null:String(body.profilePhotoVisibility);
      if(visibility!==null&&!['public','hidden'].includes(visibility))throw httpError(422,'اختر الصورة الشخصية عامة أو مخفية','profile_photo_visibility_invalid');
      await rateLimit(ctx,request,'captain-document-upload',`${user.id}:${target.id}`);
      const doc=await ctx.validateCaptainDocument(body);const docId=newId('doc');
      await ctx.expireCaptainDocuments(target.id);
      const duplicate=await ctx.db.one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1",target.id,doc.sha256);
      if(duplicate)throw ctx.captainDocumentDuplicateError(duplicate,doc.type);
      const quota=await ctx.db.one('SELECT COUNT(*) c,COALESCE(SUM(size_bytes),0) bytes FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL',target.id);
      if(quota.c>=24||quota.bytes+doc.sizeBytes>16000000){const e=httpError(413,'وصل لحد صور المستندات المحفوظة للكابتن ده');e.code='captain_document_quota_exceeded';throw e;}
      const replaced=await ctx.db.all("SELECT id,status FROM captain_documents WHERE captain_id=? AND document_type=? AND status<>'superseded'",target.id,doc.type);
      const requiredDocument=ctx.isRequiredCaptainDocumentType(target.vehicle_type,doc.type);
      const stamp=nowIso();
      await ctx.db.batch([
        [`INSERT INTO captain_documents(id,captain_id,document_type,file_name,mime_type,size_bytes,sha256,data_url,status,image_width,image_height,uploaded_by,submission_source,created_at,updated_at)
          SELECT ?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?
          WHERE NOT EXISTS (SELECT 1 FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded')
            AND (SELECT COUNT(*) FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL) < 24
            AND (SELECT COALESCE(SUM(size_bytes),0) FROM captain_documents WHERE captain_id=? AND image_destroyed_at IS NULL) + ? <= 16000000`,
          [docId,target.id,doc.type,doc.fileName,doc.mimeType,doc.sizeBytes,doc.sha256,doc.dataUrl,doc.width,doc.height,user.id,source,stamp,stamp,target.id,doc.sha256,target.id,target.id,doc.sizeBytes]],
        ["UPDATE captain_documents SET status='superseded',superseded_at=?,updated_at=? WHERE captain_id=? AND document_type=? AND status<>'superseded' AND id<>? AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[stamp,stamp,target.id,doc.type,docId,docId]],
        ...(doc.type==='profile_photo'&&visibility?[["UPDATE users SET profile_photo_visibility=? WHERE id=? AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[visibility,target.id,docId]]]:[]),
        ...(requiredDocument?[
          ["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=? AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[target.id,docId]],
          ["UPDATE offers SET status='rejected',updated_at=? WHERE captain_id=? AND status='pending' AND EXISTS (SELECT 1 FROM captain_documents WHERE id=?)",[stamp,target.id,docId]],
        ]:[]),
      ]);
      const landed=await ctx.db.one('SELECT id FROM captain_documents WHERE id=?',docId);
      if(!landed){
        const raced=await ctx.db.one("SELECT id,document_type,status,review_note FROM captain_documents WHERE captain_id=? AND sha256=? AND status<>'superseded' ORDER BY created_at DESC,id DESC LIMIT 1",target.id,doc.sha256);
        if(raced)throw ctx.captainDocumentDuplicateError(raced,doc.type);
        const e=httpError(413,'وصل لحد صور المستندات المحفوظة للكابتن ده');e.code='captain_document_quota_exceeded';throw e;
      }
      await ctx.destroyCaptainDocumentImages(target.id);
      await ctx.audit(user.id,'captain_document',docId,'uploaded_on_behalf',{captainId:target.id,documentType:doc.type,submissionSource:source,actorRole:user.role,sizeBytes:doc.sizeBytes,sha256:doc.sha256,supersededDocumentIds:replaced.map(row=>row.id)});
      const crossAccount=await ctx.db.one(`SELECT captain_id FROM captain_documents WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired') ORDER BY created_at LIMIT 1`,doc.sha256,target.id);
      if(crossAccount)await ctx.recordFraudSignal({userId:target.id,relatedUserId:crossAccount.captain_id,type:'shared_identity_document',hashValue:doc.sha256,severity:'high',details:{documentType:doc.type,crossAccount:true,uploadedBy:user.id},flagReason:'captain_document_shared_across_accounts'});
      await ctx.notify(target.id,'اترفع مستند لحسابك','فريق انجوبيا رفع مستند من اللي بعتّه، وهيتراجع قبل تفعيل حسابك ككابتن.');
      const state=await ctx.captainDocumentState(await ctx.db.one('SELECT * FROM users WHERE id=?',target.id));
      return json(request,201,{document:ctx.captainDocumentView(await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',docId)),requiredDocuments:state.required,optionalDocuments:state.optional,missingDocuments:state.missing,documentStatuses:state.statuses,optionalDocumentStatuses:state.optionalStatuses,documentsComplete:state.complete});
    }
    const adminCaptainDocumentDelete=pathname.match(/^\/api\/admin\/users\/([^/]+)\/documents\/([^/]+)$/);
    if(adminCaptainDocumentDelete&&method==='DELETE'){
      const target=await ctx.db.one('SELECT * FROM users WHERE id=?',adminCaptainDocumentDelete[1]);
      if(!target)throw httpError(404,'الكابتن غير موجود');
      if(target.id===user.id){const e=httpError(403,'احذف مستنداتك من حسابك ككابتن');e.code='self_document_upload_forbidden';throw e;}
      await ctx.expireCaptainDocuments(target.id);
      const doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=? AND captain_id=?',adminCaptainDocumentDelete[2],target.id);
      if(!doc)throw httpError(404,'المستند غير موجود');
      const statements=[['DELETE FROM captain_documents WHERE id=? AND captain_id=?',[doc.id,target.id]]];
      if(['approved','pending'].includes(doc.status)&&ctx.isRequiredCaptainDocumentType(target.vehicle_type,doc.document_type))statements.push(
        ["UPDATE users SET verification_status='pending',verification_note=NULL,verification_reviewed_at=NULL,verification_reviewed_by=NULL WHERE id=?",[target.id]],
        ["UPDATE offers SET status='rejected',updated_at=? WHERE captain_id=? AND status='pending'",[nowIso(),target.id]],
      );
      await ctx.db.batch(statements);
      await ctx.audit(user.id,'captain_document',doc.id,'deleted_on_behalf',{captainId:target.id,documentType:doc.document_type,previousStatus:doc.status,actorRole:user.role});
      return json(request,200,{ok:true});
    }

    const adminDocument=pathname.match(/^\/api\/admin\/documents\/([^/]+)$/);
    if(adminDocument&&method==='GET'){
      let doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',adminDocument[1]);
      if(!doc)throw httpError(404,'المستند غير موجود');
      if(doc.captain_id===user.id){const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك');e.code='self_review_forbidden';throw e;}
      await ctx.expireCaptainDocuments(doc.captain_id);
      doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id);
      await ctx.audit(user.id,'captain_document',doc.id,'viewed_by_admin',{captainId:doc.captain_id,documentType:doc.document_type,status:doc.status});
      const duplicateAcrossAccounts=Boolean(await ctx.db.one(`SELECT 1 x FROM captain_documents
        WHERE sha256=? AND captain_id<>? AND status NOT IN ('superseded','expired') LIMIT 1`,
        doc.sha256,doc.captain_id));
      return json(request,200,{document:{...ctx.captainDocumentView(doc),duplicateAcrossAccounts,dataUrl:doc.data_url||null}});
    }
    const adminDocumentReview=pathname.match(/^\/api\/admin\/documents\/([^/]+)\/review$/);
    if(adminDocumentReview&&method==='POST'){
      let doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',adminDocumentReview[1]);
      if(!doc)throw httpError(404,'المستند غير موجود');
      if(doc.captain_id===user.id){const e=httpError(403,'لا يمكن مراجعة مستندات حسابك بنفسك');e.code='self_review_forbidden';throw e;}
      await ctx.expireCaptainDocuments(doc.captain_id);
      doc=await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id);
      if(doc.status!=='pending'){const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة');e.code='document_not_pending';throw e;}
      const status=String(body.status||'');
      if(!['approved','rejected'].includes(status))throw httpError(422,'حالة مراجعة المستند غير صحيحة');
      const note=String(body.note||'').trim().slice(0,500)||null;
      if(status==='rejected'&&!note)throw httpError(422,'اكتب سبب رفض المستند');
      let expiresAt=null;
      if(body.expiresAt!==undefined&&body.expiresAt!==null&&body.expiresAt!==''){
        const parsed=new Date(body.expiresAt);
        if(!Number.isFinite(parsed.getTime())||parsed.getTime()<=Date.now())throw httpError(422,'تاريخ انتهاء المستند يجب أن يكون في المستقبل');
        expiresAt=parsed.toISOString();
      }
      if(status==='rejected')expiresAt=null;
      const changed=await ctx.db.run("UPDATE captain_documents SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,expires_at=?,updated_at=? WHERE id=? AND status='pending'",status,note,user.id,nowIso(),expiresAt,nowIso(),doc.id);
      if(!changesOf(changed)){const e=httpError(409,'هذا المستند لم يعد بانتظار المراجعة');e.code='document_not_pending';throw e;}
      await ctx.audit(user.id,'captain_document',doc.id,`review:${status}`,{captainId:doc.captain_id,documentType:doc.document_type,previousStatus:'pending',note,expiresAt});
      await ctx.notify(doc.captain_id,'مراجعة مستند التحقق',status==='approved'?'تم قبول مستند التحقق.':`تم رفض مستند التحقق: ${note}`);
      return json(request,200,{document:ctx.captainDocumentView(await ctx.db.one('SELECT * FROM captain_documents WHERE id=?',doc.id))});
    }
    if (method === 'POST' && pathname === '/api/admin/incidents') {
      if (typeof body.userId !== 'string' || !body.userId
        || (body.orderId !== undefined && body.orderId !== null && body.orderId !== '' && typeof body.orderId !== 'string'))
        throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا', 'incident_target_invalid');
      const target = await ctx.db.one('SELECT * FROM users WHERE id=?', body.userId);
      if (!target || PRIVILEGED_ROLES.includes(baseRole(target)) || grantedRoles(target).some((role) => PRIVILEGED_ROLES.includes(role))) throw httpError(422, 'اختر عميلًا أو كابتنًا صحيحًا');
      const type = body.type === undefined || body.type === null || body.type === '' ? 'other' : body.type;
      const severity = body.severity === undefined || body.severity === null || body.severity === ''
        ? trustIncidentClassification(type).severity : body.severity;
      if (!TRUST_INCIDENT_TYPES.includes(type)) throw httpError(422, 'نوع الواقعة غير صحيح');
      if (!TRUST_SEVERITIES.includes(severity)) throw httpError(422, 'خطورة الواقعة غير صحيحة');
      const details = typeof body.details === 'string' ? body.details.trim() : '';
      if (body.evidenceNote !== undefined && body.evidenceNote !== null && typeof body.evidenceNote !== 'string')
        throw httpError(422, 'ملاحظة الدليل غير صحيحة', 'trust_evidence_note_invalid');
      const evidenceNote = typeof body.evidenceNote === 'string' ? body.evidenceNote.trim() : '';
      if (details.length < 3 || details.length > 2000 || evidenceNote.length > 1000) throw httpError(422, 'اكتب تفاصيل الواقعة من 3 إلى 2000 حرف');
      let orderId = typeof body.orderId === 'string' && body.orderId ? body.orderId : null;
      if (orderId) {
        const order = await ctx.db.one('SELECT id, customer_id, captain_id FROM orders WHERE id=?', orderId);
        if (!order) throw httpError(404, 'الطلب غير موجود', 'order_not_found');
        if (order.customer_id !== target.id && order.captain_id !== target.id) {
          throw httpError(422, 'الطلب ده مش بتاع المستخدم المستهدف؛ لا يمكن ربط واقعة بطلب لا يخصه', 'incident_order_not_party');
        }
      }
      const incidentId = newId('inc');
      const stamp = nowIso();
      const statements = [
        [`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,evidence_note,created_at,updated_at)
         VALUES(?,?,?,?,NULL,?,?,'reported',?,?,?,?)`,
          [incidentId, target.id, user.id, orderId, type, severity, details,
            evidenceNote || null, stamp, stamp]],
        ctx.auditStatement(user.id, 'trust_incident', incidentId, 'created_by_admin',
          { userId: target.id, type, severity, orderId }),
      ];
      if (body.decision === 'proven') {
        const draft = { id: incidentId, user_id: target.id, reporter_id: user.id, order_id: orderId,
          type, severity, status: 'reported' };
        statements.push(...(await ctx.trustDecisionStatements(draft, user, 'proven', body)).statements);
      }
      await ctx.db.batch(statements);
      const incident = await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', incidentId);
      return json(request, 201, {
        incident: ctx.trustIncidentView(incident),
        user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', target.id)),
      });
    }
    const adminIncidentReview = pathname.match(/^\/api\/admin\/incidents\/([^/]+)\/review$/);
    if (method === 'POST' && adminIncidentReview) {
      const incident = await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', adminIncidentReview[1]);
      if (!incident) throw httpError(404, 'الواقعة غير موجودة');
      const decision = body.decision !== undefined && body.decision !== null && body.decision !== '' ? body.decision : body.status;
      if (!['under_review', 'proven', 'rejected', 'resolved'].includes(decision)) throw httpError(422, 'قرار مراجعة الواقعة غير صحيح', 'trust_decision_invalid');
      const terminal = ['proven', 'rejected', 'resolved'].includes(decision);
      const linkedComplaint = incident.complaint_id
        ? await ctx.db.one('SELECT * FROM complaints WHERE id=?', incident.complaint_id) : null;
      const linkedOrder = linkedComplaint?.order_id
        ? await ctx.db.one('SELECT * FROM orders WHERE id=?', linkedComplaint.order_id) : null;
      const outcome = body.outcome || null;
      if (outcome && !['resume','cancel'].includes(outcome)) throw httpError(422, 'نتيجة النزاع غير صحيحة', 'dispute_outcome_invalid');
      if (outcome && (!terminal || linkedOrder?.status !== 'disputed'))
        throw httpError(422, 'نتيجة النزاع تتسجل مع القرار النهائي لطلب متنازع عليه فقط', 'dispute_outcome_not_allowed');
      if (terminal && linkedOrder?.status === 'disputed' && !outcome) {
        throw httpError(422, 'اختر نتيجة النزاع صراحة: استكمال الطلب أو إلغاؤه', 'dispute_outcome_required');
      }
      const { statements, guard } = await ctx.trustDecisionStatements(incident, user, decision, body);
      const stamp = nowIso();
      if (linkedComplaint) {
        statements.push([`UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?,
          first_response_at=COALESCE(first_response_at,?), updated_at=? WHERE id=? AND status IN ('open','reviewing') AND ${guard.sql}`,
          [terminal ? decision : 'reviewing',
            terminal ? (typeof body.note === 'string' ? body.note.trim() : '') : linkedComplaint.resolution_note,
            terminal ? outcome : linkedComplaint.resolution_outcome,
            terminal ? user.id : linkedComplaint.resolved_by,
            terminal ? stamp : linkedComplaint.resolved_at,
            stamp, stamp, linkedComplaint.id, ...guard.params]]);
        if (terminal && linkedOrder?.status === 'disputed') {
          const nextStatus = outcome === 'cancel' ? 'cancelled'
            : (linkedOrder.pre_dispute_status || (linkedOrder.captain_id ? 'captain_selected' : 'published'));
          statements.push(
            [`UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=?
              WHERE id=? AND status='disputed' AND ${guard.sql}`,
              [nextStatus, nextStatus === 'cancelled' ? user.id : linkedOrder.cancelled_by, stamp, linkedOrder.id, ...guard.params]],
          );
          if (nextStatus === 'cancelled') {
            statements.push([`UPDATE offers SET status='rejected', updated_at=?
              WHERE order_id=? AND status='pending' AND ${guard.sql}`, [stamp, linkedOrder.id, ...guard.params]]);
          }
          statements.push(
            [`UPDATE delivery_confirmation_codes SET status='superseded', updated_at=?
              WHERE order_id=? AND status IN ('frozen','locked') AND ${guard.sql}`, [stamp, linkedOrder.id, ...guard.params]],
            ctx.auditStatement(user.id, 'order', linkedOrder.id, 'dispute_resolved',
              { complaintId: linkedComplaint.id, status: decision, outcome, nextStatus }, guard),
          );
        }
      }
      const results = await ctx.db.batch(statements);
      if (!changesOf(results[0])) throw httpError(409, 'الواقعة اتغيرت بقرار آخر؛ حدّث الصفحة وراجعها من جديد', 'trust_incident_changed');
      return json(request, 200, {
        incident: ctx.trustIncidentView(await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', incident.id)),
        user: await ctx.actorUserView(user, await ctx.db.one('SELECT * FROM users WHERE id=?', incident.user_id)),
      });
    }
    const adminFraudReview = pathname.match(/^\/api\/admin\/fraud-flags\/([^/]+)\/review$/);
    if (method === 'POST' && adminFraudReview) {
      const flagRow = await ctx.db.one('SELECT * FROM fraud_flags WHERE id=?', adminFraudReview[1]);
      if (!flagRow) throw httpError(404, 'تنبيه الاحتيال غير موجود');
      if (flagRow.user_id === user.id) throw httpError(403, 'لا يمكنك مراجعة تنبيه احتيال يخص حسابك؛ يحتاج مسؤولًا آخر', 'fraud_review_self_forbidden');
      const decision = String(body.decision || '');
      if (!['dismissed','confirmed'].includes(decision)) throw httpError(422, 'اختر قرار مراجعة التنبيه: استبعاد أو تأكيد', 'fraud_review_decision_required');
      const reason = ctx.cleanReason(body);
      const results = await ctx.db.batch([
        ["UPDATE fraud_flags SET status=? WHERE id=? AND status='open'", [decision, flagRow.id]],
        [`INSERT INTO audit_log(id,actor_id,entity,entity_id,action,metadata,created_at)
          SELECT ?,?,'fraud_flag',?,?,?,?
          WHERE EXISTS (SELECT 1 FROM fraud_flags WHERE id=? AND status=?)`,
          [newId('aud'), user.id, flagRow.id, `review:${decision}`,
          JSON.stringify({ userId: flagRow.user_id, flagReason: flagRow.reason, severity: flagRow.severity, reason }),
          nowIso(), flagRow.id, decision]],
      ]);
      if (!results[0]?.meta?.changes) throw httpError(409, 'التنبيه ده اتراجع بالفعل', 'fraud_flag_already_reviewed');
      return json(request, 200, { ok: true, fraudFlag: await ctx.db.one('SELECT * FROM fraud_flags WHERE id=?', flagRow.id) });
    }
    const adminComplaint = pathname.match(/^\/api\/admin\/complaints\/([^/]+)\/status$/);
    if (method === 'POST' && adminComplaint) {
      const status = body.status;
      if (!['open', 'reviewing', 'proven', 'rejected', 'resolved'].includes(status)) {
        throw httpError(422, 'حالة شكوى غير صحيحة');
      }
      const complaint = await ctx.db.one('SELECT * FROM complaints WHERE id=?', adminComplaint[1]);
      if (!complaint) throw httpError(404, 'الشكوى غير موجودة');
      if (user.role === 'support' && !(await ctx.hasCap('trust.manage')) && (status !== 'reviewing' || body.outcome)) throw httpError(403, 'خدمة العملاء تراجع الشكوى فقط، والقرار النهائي للإدارة');
      if (user.role === 'support' && complaint.assigned_to && complaint.assigned_to !== user.id) throw httpError(403, 'الشكوى مسندة لموظف دعم آخر');
      const terminal = ['proven','rejected','resolved'].includes(status);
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
      const order = complaint.order_id ? await ctx.db.one('SELECT * FROM orders WHERE id=?', complaint.order_id) : null;
      if (outcome && (!terminal || order?.status !== 'disputed'))
        throw httpError(422, 'نتيجة النزاع تتسجل مع القرار النهائي لطلب متنازع عليه فقط', 'dispute_outcome_not_allowed');
      if (terminal && order?.status === 'disputed' && !outcome) {
        throw httpError(422, 'اختر نتيجة النزاع صراحة: استكمال الطلب أو إلغاؤه', 'dispute_outcome_required');
      }
      // One D1 batch for the whole decision: complaint + order outcome +
      // offers/codes + trust incident + user probation/suspension +
      // audits + notifications. Dependent statements are guarded on the
      // complaint transition stamp, so a concurrent decision cannot
      // half-apply (complaint decided but order/incident untouched).
      const stamp = nowIso();
      const guard = { sql: 'EXISTS (SELECT 1 FROM complaints WHERE id=? AND status=? AND updated_at=?)',
        params: [complaint.id, status, stamp] };
      const statements = [
        [`UPDATE complaints SET status=?, resolution_note=?, resolution_outcome=?, resolved_by=?, resolved_at=?, first_response_at=COALESCE(first_response_at,?), assigned_to=COALESCE(assigned_to,?), assigned_at=COALESCE(assigned_at,?), updated_at=? WHERE id=? AND status=?`,
          [status, terminal ? note : complaint.resolution_note, terminal ? outcome : complaint.resolution_outcome, terminal ? user.id : complaint.resolved_by,
            terminal ? stamp : complaint.resolved_at, stamp, user.role === 'support' ? user.id : complaint.assigned_to,
            user.role === 'support' ? stamp : complaint.assigned_at, stamp, complaint.id, complaint.status]],
      ];
      if (terminal && order?.status === 'disputed') {
        const nextStatus = outcome === 'cancel' ? 'cancelled' : (order.pre_dispute_status || (order.captain_id ? 'captain_selected' : 'published'));
        statements.push([`UPDATE orders SET status=?, cancelled_by=?, pre_dispute_status=NULL, updated_at=?
          WHERE id=? AND status='disputed' AND ${guard.sql}`,
          [nextStatus, nextStatus === 'cancelled' ? user.id : order.cancelled_by, stamp, order.id, ...guard.params]]);
        if (nextStatus === 'cancelled') {
          statements.push([`UPDATE offers SET status='rejected', updated_at=?
            WHERE order_id=? AND status='pending' AND ${guard.sql}`, [stamp, order.id, ...guard.params]]);
        }
        statements.push(
          [`UPDATE delivery_confirmation_codes SET status='superseded', updated_at=?
            WHERE order_id=? AND status IN ('frozen','locked') AND ${guard.sql}`, [stamp, order.id, ...guard.params]],
          ctx.auditStatement(user.id, 'order', order.id, 'dispute_resolved',
            { complaintId: complaint.id, status, outcome, nextStatus, note,
              fromStatus: order.pre_dispute_status || null, orderType: order.type,
              actualPurchaseAmount: order.actual_purchase_amount ?? null,
              finalFare: order.final_fare ?? null }, guard),
        );
      }
      statements.push(ctx.auditStatement(user.id, 'complaint', complaint.id, `status:${status}`, { note: note || null, outcome }, guard));
      if (status === 'reviewing') {
        statements.push(...await ctx.notifyStatements(complaint.reporter_id, 'بدأت مراجعة الشكوى', 'شكواك قيد المراجعة الآن.', complaint.order_id, guard));
      }
      if (terminal) {
        // Staff-opened disputes: both order parties receive the decision.
        for (const recipientId of [...new Set([complaint.reporter_id, complaint.against_id,
          order?.customer_id, order?.captain_id].filter(Boolean))]) {
          statements.push(...await ctx.notifyStatements(recipientId, 'قرار الإدارة في الشكوى', note, complaint.order_id, guard));
        }
      }
      let trustIncident = null;
      if (complaint.against_id && (user.role !== 'support' || await ctx.hasCap('trust.manage'))) {
        trustIncident = await ctx.db.one('SELECT * FROM trust_incidents WHERE complaint_id=?', complaint.id);
        if (!trustIncident) {
          const classified = trustIncidentClassification(complaint.category);
          trustIncident = { id: newId('inc'), user_id: complaint.against_id, reporter_id: complaint.reporter_id,
            order_id: complaint.order_id, complaint_id: complaint.id, type: classified.type,
            severity: classified.severity, status: 'reported' };
          statements.push(
            [`INSERT INTO trust_incidents(id,user_id,reporter_id,order_id,complaint_id,type,severity,status,details,created_at,updated_at)
              SELECT ?,?,?,?,?,?,?,'reported',?,?,? WHERE ${guard.sql}`,
              [trustIncident.id, complaint.against_id, complaint.reporter_id, complaint.order_id, complaint.id,
                classified.type, classified.severity, complaint.details, stamp, stamp, ...guard.params]],
            ctx.auditStatement(complaint.reporter_id, 'trust_incident', trustIncident.id, 'reported',
              { complaintId: complaint.id, type: classified.type, severity: classified.severity }, guard),
          );
        }
        const decision = terminal ? status : status === 'reviewing' && trustIncident.status === 'reported' ? 'under_review' : null;
        if (decision && trustIncident.status !== decision) {
          statements.push(...(await ctx.trustDecisionStatements(trustIncident, user, decision,
            { ...body, note: note || 'قيد مراجعة الإدارة' }, guard)).statements);
        }
      }
      const results = await ctx.db.batch(statements);
      if (!changesOf(results[0])) throw httpError(409, 'الشكوى اتغيرت بقرار آخر؛ حدّث الصفحة وراجعها من جديد', 'complaint_changed');
      const freshOrder = order ? await ctx.db.one('SELECT * FROM orders WHERE id=?', order.id) : null;
      const freshIncident = trustIncident
        ? await ctx.db.one('SELECT * FROM trust_incidents WHERE id=?', trustIncident.id) : null;
      return json(request, 200, user.role === 'support'
        ? { ok: true, complaint: ctx.supportComplaintView(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id)),
            order: freshOrder ? ctx.supportOrderView(freshOrder) : null }
        : { ok: true, complaint: ctx.complaintView(await ctx.db.one('SELECT * FROM complaints WHERE id=?', complaint.id)),
            trustIncident: freshIncident ? ctx.trustIncidentView(freshIncident) : null,
            order: freshOrder ? await ctx.orderView(freshOrder, user) : null });
    }
  }

  throw httpError(404, 'المسار غير موجود');
}

export default {
  async scheduled(controller, env, ctx) {
    // Every independent task runs even if another fails; each failure is
    // logged sanitized and alerted internally by runOperationalTask, then
    // the first failure is rethrown so the cron run itself reports failed
    // instead of silently swallowing the error.
    const tasks = [
      ['nominatim_cache_cleanup', () => processNominatimCacheCleanup(env)],
      ['point_purchase_expiry', () => processPointPurchaseExpiry(env)],
      ['offer_expiry', () => processOfferExpiry(env)],
      ['fcm_outbox', () => processNotificationDeliveries(env)],
      ['rate_limit_cleanup', () => processRateLimitCleanup(env)],
      ['expired_session_cleanup', () => processExpiredSessionCleanup(env)],
      // Invariant sweep every 5 minutes of the minute cron, not every minute.
      ...(new Date(controller?.scheduledTime || Date.now()).getUTCMinutes() % 5 === 0
        ? [['observability_invariants', () => processObservabilityInvariants(env)],
           ['privacy_retention_cleanup', () => processPrivacyRetentionCleanup(env)]] : []),
    ];
    const run = (async () => {
      const settled = await Promise.allSettled(tasks.map(([task, fn]) => runOperationalTask(env, task, fn)));
      const failed = settled.find((entry) => entry.status === 'rejected');
      if (failed) throw failed.reason;
    })();
    ctx.waitUntil(run);
    return run;
  },
  async fetch(request, env) {
    const startedAt = Date.now();
    let pathname = '/';
    try { pathname = new URL(request.url).pathname; } catch { /* sanitized below */ }
    try {
      const response = await handleRequest(request, env);
      if (pathname.startsWith('/api/')) {
        const status = response.status || 500;
        operationalLog(status >= 500 ? 'error' : [401, 403, 429].includes(status) ? 'warn' : 'info',
          'http_request_completed', { requestId: requestIds.get(request), method: request.method,
            path: pathname, status, durationMs: Date.now() - startedAt });
      }
      return response;
    } catch (error) {
      markDatabaseUnavailable(error);
      const status = error.status || 500;
      const requestId = requestIds.get(request) || crypto.randomUUID();
      if (pathname.startsWith('/api/')) {
        operationalLog(status >= 500 ? 'error' : [401, 403, 429].includes(status) ? 'warn' : 'info',
          'http_request_completed', { requestId, method: request.method, path: pathname, status,
            durationMs: Date.now() - startedAt,
            code: sanitizeOperationalCode(error.code, status >= 500 ? 'internal_error' : 'request_rejected') });
      }
      const headers = {};
      if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      if (error.rateLimit) {
        headers['X-RateLimit-Limit'] = String(error.rateLimit.limit);
        headers['X-RateLimit-Remaining'] = String(error.rateLimit.remaining);
        headers['X-RateLimit-Reset'] = String(error.rateLimit.reset);
      }
      return json(request, status, {
        error: publicErrorMessage(error, status), requestId,
        ...(error.code ? { code: error.code } : {}), ...(error.orderSuspension ? { orderSuspension: error.orderSuspension } : {}), ...(error.deliveryConfirmation ? { deliveryConfirmation: error.deliveryConfirmation } : {}), ...(error.config ? { config: error.config } : {}), ...(error.blockers ? { blockers: error.blockers } : {}), ...(error.consent ? { consent: error.consent } : {}), ...(error.missingDocuments ? { missingDocuments: error.missingDocuments, documentStatuses: error.documentStatuses } : {}) , ...(error.documentStatus ? { documentStatus: error.documentStatus, documentType: error.documentType } : {}),
      }, headers, env);
    }
  },
};

// deploy trigger 2026-12-30
