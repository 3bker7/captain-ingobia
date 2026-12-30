'use strict';

const MIN_CAPTAIN_FARE = 30;
const FREE_NEGOTIATIONS_PER_DAY = 3;
const EXTRA_NEGOTIATION_PRICE = 5;
const REFERRAL_EXEMPT_ORDERS = 15;
const RANKING_MIN_COMPLETED = 50;
const RIDE_VEHICLE_CAPACITY = { taxi: 4, private_car: 4, microbus: 14, motorcycle: 1 };
const WASLNY_SAFETY_REASON = 'الموتسيكل في وصلني لنفس النوع فقط: الراكب مع كابتن راجل والراكبة مع كابتن ست';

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
  for (const key of ['pickupLat', 'pickupLng', 'dropoffLat', 'dropoffLng']) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== '' && !Number.isFinite(Number(input[key]))) {
      errors.push('إحداثيات الموقع غير صحيحة');
      break;
    }
  }
  return { ok: errors.length === 0, errors, purchaseEstimate, proposedFare, passengerCount, vehiclePreference, vehicleType, stops, passengerGender, passengerRelationship, passengerName, passengerPhone, recipientName, recipientPhone, preferredCaptainGender: ['any','male','female'].includes(input.preferredCaptainGender) ? input.preferredCaptainGender : 'any' };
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
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [lat1, lng1, lat2, lng2] = nums;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}

function captainScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  if (completed < RANKING_MIN_COMPLETED) return null;
  const rating = Number(stats.averageRating || 0);
  const cancellationRate = Number(stats.cancellationRate || 0);
  const onTimeRate = stats.onTimeRate === undefined ? 1 : Number(stats.onTimeRate);
  const provenComplaints = Number(stats.provenComplaints || 0);
  // Ranking rewards real performance; purchased negotiation points are deliberately absent.
  return Math.round((
    Math.min(completed, 500) * 0.35 +
    rating * 18 +
    onTimeRate * 20 -
    cancellationRate * 35 -
    provenComplaints * 8
  ) * 100) / 100;
}

function customerScore(stats = {}) {
  const completed = Number(stats.completedOrders || 0);
  const rating = Number(stats.averageRating || 0);
  const cancellationRate = Number(stats.cancellationRate || 0);
  const provenComplaints = Number(stats.provenComplaints || 0);
  return Math.round((Math.min(completed, 300) * 0.3 + rating * 16 - cancellationRate * 30 - provenComplaints * 8) * 100) / 100;
}

module.exports = {
  MIN_CAPTAIN_FARE,
  FREE_NEGOTIATIONS_PER_DAY,
  EXTRA_NEGOTIATION_PRICE,
  REFERRAL_EXEMPT_ORDERS,
  RANKING_MIN_COMPLETED,
  RIDE_VEHICLE_CAPACITY,
  WASLNY_SAFETY_REASON,
  DEFAULT_FEE_TIERS,
  ORDER_STATUSES,
  cairoDateKey,
  money,
  validateOrderInput,
  feeForFare,
  haversineKm,
  captainScore,
  customerScore,
};
