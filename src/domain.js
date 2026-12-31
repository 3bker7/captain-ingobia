'use strict';

const MIN_CAPTAIN_FARE = 30;
const FREE_NEGOTIATIONS_PER_DAY = 3;
const EXTRA_NEGOTIATION_PRICE = 5;
const REFERRAL_EXEMPT_ORDERS = 15;
const RANKING_MIN_COMPLETED = 50;
const RIDE_VEHICLE_CAPACITY = { taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 };
const WASLNY_SAFETY_REASON = 'الموتسيكل في وصلني لنفس النوع فقط: الراكب مع كابتن راجل والراكبة مع كابتن ست';
const LEGAL_DOCUMENTS = {
  privacy: { version: '2026-12-30.1', updatedAt: '2026-12-30' },
  customerTerms: { version: '2026-12-30.1', updatedAt: '2026-12-30' },
  captainGuide: { version: '2026-12-30.1', updatedAt: '2026-12-30' },
};
const COMPLAINT_SLA_HOURS = 72;
const CAPTAIN_DOCUMENT_TYPES = ['national_id','driving_license','vehicle_license','vehicle_photo'];
const TRUST_NEW_COMPLETED = 3;
const TRUST_LIMITED_PURCHASE_EGP = 500;
const TRUST_INCIDENT_TYPES = ['theft','fraud','safety','damage','delay','no_show','abuse','payment','quality','other'];
const TRUST_SEVERITIES = ['minor','medium','serious'];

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

function cairoDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function pinCoordinate(value) {
  return value === undefined || value === null || value === '' ? null : Number(value);
}
function validatePin(input, prefix, label, errors) {
  const lat = pinCoordinate(input[`${prefix}Lat`]);
  const lng = pinCoordinate(input[`${prefix}Lng`]);
  const rawAccuracy = input[`${prefix}Accuracy`];
  const accuracy = rawAccuracy === undefined || rawAccuracy === null || rawAccuracy === '' ? null : Number(rawAccuracy);
  const confirmed = [true, 1, '1', 'true'].includes(input[`${prefix}PinConfirmed`]);
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100000)) {
    errors.push(`دقة موقع ${label} غير صحيحة`);
  }
  if (lat === null && lng === null) {
    if (accuracy !== null) errors.push(`دقة موقع ${label} تحتاج إحداثيات`);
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
function validateSavedAddress(input = {}) {
  const errors = [];
  const label = String(input.label || '').trim();
  const address = String(input.address || '').trim();
  const kind = String(input.kind || 'other').trim();
  const notes = String(input.notes || '').trim() || null;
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
function validateOrderInput(input = {}) {
  const errors = [];
  const type = input.type;
  if (!['purchase', 'pickup_delivery', 'ride'].includes(type)) errors.push('نوع الطلب غير صحيح');
  if (input.preferredCaptainGender !== undefined && !['any','male','female'].includes(input.preferredCaptainGender)) errors.push('اختيار نوع الكابتن غير صحيح');
  const isRide = type === 'ride';
  if (!isRide && !String(input.placeName || '').trim()) errors.push('اسم المكان مطلوب');
  if (!String(input.pickupAddress || '').trim()) errors.push(isRide ? 'مكان الركوب مطلوب' : 'عنوان الاستلام مطلوب');
  if (!String(input.dropoffAddress || '').trim()) errors.push(isRide ? 'الوجهة مطلوبة' : 'عنوان التسليم مطلوب');
  if (!isRide && !String(input.details || '').trim()) errors.push('تفاصيل الغرض مطلوبة');
  const purchaseEstimate = isRide ? 0 : money(input.purchaseEstimate);
  const proposedFare = money(input.proposedFare);
  if (purchaseEstimate === null || purchaseEstimate < 0) errors.push('قيمة المشتريات غير صحيحة');
  if (proposedFare === null || proposedFare < MIN_CAPTAIN_FARE) {
    errors.push(`الحد الأدنى لأجرة الكابتن ${MIN_CAPTAIN_FARE} جنيهًا`);
  }
  let passengerCount = null;
  let vehiclePreference = null;
  let vehicleType = null;
  let stops = null;
  let passengerGender = null;
  let passengerRelationship = null;
  let passengerName = null;
  let passengerPhone = null;
  let recipientName = String(input.recipientName || '').trim() || null;
  let recipientPhone = String(input.recipientPhone || '').replace(/[\s-]/g, '') || null;
  if (recipientName && recipientName.length > 80) errors.push('اسم المستلم طويل جدًا');
  if (recipientPhone && !/^\+?\d{10,15}$/.test(recipientPhone)) errors.push('رقم هاتف المستلم غير صحيح');
  if (isRide) { recipientName = null; recipientPhone = null; }
  if (isRide) {
    vehicleType = String(input.vehicleType || input.rideVehicleType || 'taxi').trim();
    if (!Object.hasOwn(RIDE_VEHICLE_CAPACITY, vehicleType)) errors.push('نوع المركبة غير صحيح');
    passengerCount = Number(input.passengerCount ?? 1);
    const capacity = RIDE_VEHICLE_CAPACITY[vehicleType] || 4;
    if (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > capacity) {
      errors.push(vehicleType === 'motorcycle' ? 'الموتسيكل لراكب واحد فقط' : `عدد الركاب من 1 إلى ${capacity}`);
    }
    vehiclePreference = String(input.vehiclePreference || 'standard').trim();
    if (!['standard', 'comfort', 'family'].includes(vehiclePreference)) {
      errors.push('تفضيل السيارة غير صحيح');
    }
    stops = String(input.stops || '').trim() || null;
    if (stops && stops.length > 300) errors.push('محطات التوقف طويلة جدًا');
    passengerGender = ['male','female'].includes(input.passengerGender) ? input.passengerGender : null;
    if (input.passengerGender && !passengerGender) errors.push('اختر مين اللي هيركب: راجل أو ست');
    if (vehicleType === 'motorcycle' && !passengerGender) errors.push('مين اللي هيركب؟ اختر راجل أو ست للموتسيكل');
    passengerRelationship = String(input.passengerRelationship || '').trim() || null;
    if (passengerRelationship && !['self','son','daughter','husband','wife','relative','other'].includes(passengerRelationship)) errors.push('صلة الراكب غير صحيحة');
    passengerName = String(input.passengerName || '').trim() || null;
    if (passengerName && passengerName.length > 80) errors.push('اسم الراكب طويل جدًا');
    passengerPhone = String(input.passengerPhone || '').replace(/[\s-]/g, '') || null;
    if (passengerPhone && !/^\+?\d{10,15}$/.test(passengerPhone)) errors.push('رقم هاتف الراكب غير صحيح');
  }
  const pickupPin = validatePin(input, 'pickup', isRide ? 'مكان الركوب' : 'مكان الاستلام', errors);
  const dropoffPin = validatePin(input, 'dropoff', isRide ? 'الوجهة' : 'مكان التوصيل', errors);
  return { ok: errors.length === 0, errors, purchaseEstimate, proposedFare, passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone, pickupLat: pickupPin.lat, pickupLng: pickupPin.lng, pickupPinConfirmed: pickupPin.pinConfirmed, pickupAccuracy: pickupPin.accuracy, dropoffLat: dropoffPin.lat, dropoffLng: dropoffPin.lng, dropoffPinConfirmed: dropoffPin.pinConfirmed, dropoffAccuracy: dropoffPin.accuracy, preferredCaptainGender: ['any','male','female'].includes(input.preferredCaptainGender) ? input.preferredCaptainGender : 'any' };
}

function feeForFare(fare, tiers = DEFAULT_FEE_TIERS) {
  const amount = money(fare);
  if (amount === null || amount < MIN_CAPTAIN_FARE) return null;
  const tier = [...tiers]
    .sort((a, b) => a.minFare - b.minFare)
    .find((t) => amount >= t.minFare && (t.maxFare === null || amount <= t.maxFare));
  return tier ? money(tier.fee) : null;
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
  const ratingSum = Number(stats.ratingSum ?? (Number(stats.averageRating || 0) * ratingsCount));
  // Bayesian shrinkage: a few 5-star ratings cannot look like a long record.
  const adjustedRating = ratingsCount ? (ratingSum + 3.8 * 5) / (ratingsCount + 5) : null;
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
  if (ratingsCount >= 10 && adjustedRating >= 4.7) badges.push({ key: 'top_rated', label: 'تقييم ممتاز', detail: `${ratingsCount} تقييم بعد طلبات مكتملة` });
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
      detail: timedOrders ? `${timedOrders} طلب له وقت متفق عليه` : 'لا توجد طلبات موقوتة كافية' },
    { key: 'verification', label: 'التحقق وعمر الحساب', value: accountAgeDays,
      detail: `${verifiedIdentity ? 'هوية موثقة' : 'هوية غير موثقة'} · ${phoneVerified ? 'هاتف موثق' : 'هاتف غير موثق'} · حساب عمره ${accountAgeDays} يوم` },
    { key: 'incidents', label: 'وقائع مثبتة', value: provenTotal,
      detail: provenTotal ? `${serious} خطيرة · ${medium} متوسطة · ${minor} بسيطة. الشكوى غير المثبتة لا تخفض النقاط` : 'لا وقائع مثبتة' },
    { key: 'anti_gaming', label: 'منع التلاعب', value: null,
      detail: 'النقاط المشتراة لا تدخل الثقة، وتكرار نفس الطرف له سقف في الخبرة والتقييم' },
  ];
  return {
    score, level, label, isNew, role,
    confidence: completed >= 25 && ratingsCount >= 10 ? 'high' : completed >= 10 ? 'medium' : 'low',
    completedOrders: completed, effectiveCompletedOrders: Math.round(effectiveCompleted * 100) / 100,
    distinctCounterparties: Number(stats.distinctCounterparties || 0),
    ratingsCount, adjustedRating: adjustedRating === null ? null : Math.round(adjustedRating * 100) / 100,
    badges, factors,
    probation: probationActive ? { active: true, until: probationUntil, restriction,
      reason: stats.trustRestrictionReason || null,
      limitedPurchaseEgp: restriction === 'limited_value' ? TRUST_LIMITED_PURCHASE_EGP : null } : { active: false, until: null, restriction: 'none' },
    explanation: isNew
      ? 'حساب جديد: لا توجد نقاط ثقة بعد حتى يكتمل 3 طلبات حقيقية.'
      : 'النقاط من طلبات مكتملة وتقييم وإلغاء ووقت وتحقق ووقائع مثبتة فقط؛ شراء نقاط التفاوض لا يرفعها.',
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

function customerScore(stats = {}) {
  const completed = Number(stats.roleCompletedOrders ?? stats.customerCompletedOrders ?? stats.completedOrders ?? 0);
  return trustProfile({ ...stats, roleCompletedOrders: completed }, 'customer').score ?? 0;
}

module.exports = {
  MIN_CAPTAIN_FARE,
  FREE_NEGOTIATIONS_PER_DAY,
  EXTRA_NEGOTIATION_PRICE,
  REFERRAL_EXEMPT_ORDERS,
  RANKING_MIN_COMPLETED,
  RIDE_VEHICLE_CAPACITY,
  WASLNY_SAFETY_REASON, LEGAL_DOCUMENTS, COMPLAINT_SLA_HOURS, CAPTAIN_DOCUMENT_TYPES,
  TRUST_NEW_COMPLETED, TRUST_LIMITED_PURCHASE_EGP, TRUST_INCIDENT_TYPES, TRUST_SEVERITIES,
  DEFAULT_FEE_TIERS,
  ORDER_STATUSES,
  cairoDateKey,
  money,
  validateOrderInput,
  validatePin,
  validateSavedAddress,
  feeForFare,
  haversineKm,
  approximateArea,
  captainScore,
  customerScore,
  trustProfile,
  ACTIVITY_RANK_LEVELS,
  activityRank,
  trustIncidentClassification,
  trustProbationPolicy,
};
