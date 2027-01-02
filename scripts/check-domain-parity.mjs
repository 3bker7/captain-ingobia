// Domain drift guard: src/domain.js (Node) and the domain section of
// worker/src/index.js are two copies of the same rules. This check fails
// when a constant or an exported rule exists on only one side, when a
// constant value differs, or when a rule returns different output for the
// same input — so changing one copy alone cannot ship silently.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const domain = require('../src/domain.js');
const worker = await import('../worker/src/index.js');

const clone = (value) => {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]));
  }
  return value;
};
let checks = 0;
const same = (label, nodeValue, workerValue) => {
  assert.deepStrictEqual(clone(workerValue), clone(nodeValue), `domain drift: ${label}`);
  checks += 1;
};

// Every Node domain export must exist in the Worker copy, and every
// non-function constant must be identical.
for (const [key, value] of Object.entries(domain)) {
  assert.ok(key in worker, `domain drift: worker is missing export ${key}`);
  if (typeof value !== 'function') same(`constant ${key}`, value, worker[key]);
}

const fixedNow = new Date('2026-12-31T10:00:00.000Z');
const cases = {
  money: [[0], [30], [49.999], ['12.345'], [null], ['x'], [undefined], [1e308], [8.9e307], ['1e15'], [[50]], [true], [''], [90000000000000], [90000000000000.01]],
  incidentSwitchState: [['money', null], ['coupons', { value: '{"paused":true,"reason":"x"}', updated_by: 'dev', updated_at: '2026-12-31T00:00:00.000Z' }], ['notifications', { value: 'corrupt', updated_by: 'dev', updated_at: '2026-12-31T00:00:00.000Z' }], ['nope', null]],
  cairoDateKey: [[fixedNow], [new Date('2026-01-01T22:30:00.000Z')]],
  cairoMonthRange: [['2026-12'], ['2026-01'], ['2024-02'], ['2026-13'], ['x'], [null], ['1999-12']],
  cairoEarningsPeriods: [[fixedNow], [new Date('2026-01-01T22:30:00.000Z')], [new Date('2026-07-15T21:30:00.000Z')]],
  accountingDateRange: [[null, null], ['2026-01-01', '2026-01-31'], ['2026-04-24', '2026-04-24'], ['2026-10-29', '2026-10-30'], ['2026-02-30', null], ['x', null], ['2026-02-01', '2026-01-01'], ['2026-01-31T23:59:59.000Z', '2026-01-31T23:59:59.000Z']],
  cairoPeriodBuckets: [['daily', null, fixedNow, 62], ['monthly', null, fixedNow, 24],
    ['daily', { fromInstant: '2026-04-22T22:00:00.000Z', toExclusive: '2026-04-25T21:00:00.000Z' }, fixedNow, 62],
    ['daily', { fromInstant: '2026-10-28T22:00:00.000Z', toExclusive: '2026-10-30T22:00:00.000Z' }, fixedNow, 62],
    ['monthly', { fromInstant: '2025-12-31T22:00:00.000Z', toExclusive: '2026-02-28T22:00:00.000Z' }, fixedNow, 24],
    ['daily', { fromInstant: '2020-01-01T00:00:00.000Z', toExclusive: '2026-01-01T00:00:00.000Z' }, fixedNow, 62]],
  feeForFare: [[29], [30], [49], [49.01], [49.99], [50], [100], [100.01], [100.99], [101], [200], [200.01], [201], [250], ['x'], [[50]], [true],
    [75, [{ minFare: 30, maxFare: null, fee: 7 }]],
    [250, [{ minFare: 30, maxFare: 49, fee: 0 }, { minFare: 50, maxFare: 100, fee: 10 }, { minFare: 101, maxFare: 200, fee: 15 }, { minFare: 201, maxFare: 500, fee: 25 }]],
    [200.5, [{ minFare: 30, maxFare: 49, fee: 0 }, { minFare: 50, maxFare: 100, fee: 10 }, { minFare: 101, maxFare: 200, fee: 15 }, { minFare: 201, maxFare: 500, fee: 25 }]]],
  feeTierUnavailableMessage: [[49.99], [200.01], [250], ['x']],
  customerFeeForBase: [[0], [199.99], [200], [250], [300], [300.01], [400], [1000], [333.33], [-1], ['x'], [null]],
  customerFeeBase: [[50, 150], [50, 0], [50], ['x', 10], [50, -1]],
  customerFeeEstimate: [[50, 149.99], [50, 150], [100, 200], [100, 200.01], [60, 0]],
  captainDebtState: [[0], [50], [100], [100.01], [250], [null], ['x']],
  customerFeeForOrder: [[500, 0], [500, 2], [500, 3], [250, 3], [150, 0], [300.01, 4], ['x', 0], [500, -1]],
  orderStageLabel: [['ride', 'en_route_pickup'], ['purchase', 'purchased_or_received'], ['pickup_delivery', 'purchased_or_received'], ['ride', 'mystery'], [null, null]],
  haversineKm: [[30.0444, 31.2357, 31.2001, 29.9187], [0, 0, 0, 0], [91, 0, 0, 0], ['x', 0, 0, 0]],
  approximateArea: [
    ['شارع التحرير، وسط البلد، القاهرة، مصر', 'منطقة تقريبية'],
    ['أ', 'منطقة تقريبية'],
    ['', 'منطقة تقريبية'],
  ],
  validateSavedAddress: [
    [{ label: 'البيت', address: 'شارع 1، الزقازيق', kind: 'home', isDefault: true }],
    [{ label: 'x', address: 'ab', kind: 'castle', notes: 'ن'.repeat(201) }],
    [{ label: 'الشغل', address: 'طريق 2', kind: 'work', lat: 30.5, lng: 31.5, pinConfirmed: true }],
    [{ label: 'الشغل', address: 'طريق 2', kind: 'work', lat: 30.5, lng: 31.5 }],
  ],
  validateOrderInput: [
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 29 }],
    [{ type: 'pickup_delivery', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'شحنة', purchaseEstimate: 999, proposedFare: 50, recipientName: 'مستلم', recipientPhone: '01001234567' }],
    [{ type: 'pickup_delivery', placeName: 'أحمد', pickupAddress: '12 شارع التحرير، الزقازيق', dropoffAddress: '١٢ شارع التحرير الزقازيق', details: 'مفتاح', proposedFare: 50 }],
    [{ type: 'pickup_delivery', placeName: 'أحمد', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'مفتاح', proposedFare: 50, recipientName: 'سارة' }],
    [{ type: 'pickup_delivery', placeName: 'أحمد', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'مفتاح', proposedFare: 50, recipientName: 'سارة', recipientPhone: '+٢٠١٠١٢٣٤٥٦٧٨' }],
    [{ type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 50, vehicleType: 'motorcycle', passengerCount: 1, passengerGender: 'female', preferredCaptainGender: 'male' }],
    [{ type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 50, vehicleType: 'motorcycle', passengerCount: 2 }],
    [{ type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 50, vehicleType: 'microbus', passengerCount: 14, stops: 'محطة' }],
    [{ type: 'ride', pickupAddress: '12 شارع التحرير، الزقازيق', dropoffAddress: '١٢ شارع التحرير الزقازيق', proposedFare: 50, vehicleType: 'taxi', passengerCount: 2 }],
    [{ type: 'ride', pickupAddress: 'أ', dropoffAddress: 'ب', proposedFare: 50, vehicleType: 'taxi' }],
    [{ type: 'castle', proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: -1, proposedFare: 50, preferredCaptainGender: 'x' }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, pickupLat: 30.5, pickupLng: 31.5, pickupAccuracy: 12.34, pickupPinConfirmed: true }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, pickupLat: 30.5, pickupAccuracy: -1 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, promisedMinutes: '45' }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, promisedMinutes: 'x' }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, promisedMinutes: 0 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: '', proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 0, proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseLimit: 150, proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseLimit: 150, purchaseEstimate: 200, proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 49.99 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 250 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 200, proposedFare: 250 },
      [{ minFare: 30, maxFare: 49, fee: 0 }, { minFare: 50, maxFare: 100, fee: 10 }, { minFare: 101, maxFare: 200, fee: 15 }, { minFare: 201, maxFare: 500, fee: 25 }]],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 1e308, proposedFare: 50 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: [200], proposedFare: true }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 1000000.01, proposedFare: 100000.01, promisedMinutes: 10081 }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, promisedMinutes: [45] }],
    [{ type: 'purchase', placeName: 'محل', pickupAddress: 'أ', dropoffAddress: 'ب', details: 'غرض', purchaseEstimate: 10, proposedFare: 50, promisedMinutes: '1e3' }],
  ],
  purchaseApprovalDecision: [
    [{ purchaseLimit: 200, actualPurchaseAmount: 180 }],
    [{ purchaseLimit: 200, actualPurchaseAmount: 230 }],
    [{ purchaseLimit: 200, approvedPurchaseLimit: 230, actualPurchaseAmount: 225 }],
    [{ purchaseLimit: 200, approvedPurchaseLimit: 230, actualPurchaseAmount: 240 }],
    [{ purchaseLimit: 200, actualPurchaseAmount: 180, substituteText: 'بديل' }],
    [{ purchaseLimit: 200, approvedPurchaseLimit: 180, approvedSubstituteText: 'بديل', actualPurchaseAmount: 180, substituteText: 'بديل' }],
    [{ purchaseLimit: 200, approvedPurchaseLimit: 180, approvedSubstituteText: 'بديل', actualPurchaseAmount: 180, substituteText: 'بديل تاني' }],
  ],
  trustIncidentClassification: [['theft'], ['سرقة'], ['fraud'], ['safety'], ['damage'], ['delay'], ['no_show'], ['abuse'], ['payment'], ['quality'], ['whatever'], ['']],
  trustProbationPolicy: [['theft', 'minor'], ['other', 'serious'], ['delay', 'medium'], ['quality', 'minor']],
  trustProfile: [
    [{}, 'customer', fixedNow],
    [{ roleCompletedOrders: 2 }, 'captain', fixedNow],
    [{ roleCompletedOrders: 60, effectiveCompletedOrders: 40, ratingsCount: 20, averageRating: 4.9, distinctCounterparties: 30, verifiedIdentity: true, phoneVerified: true, accountAgeDays: 200 }, 'captain', fixedNow],
    [{ roleCompletedOrders: 10, provenIncidents: { serious: 1 }, probationUntil: '2027-03-01T00:00:00.000Z', trustRestriction: 'orders_paused' }, 'customer', fixedNow],
    [{ roleCompletedOrders: 10, cancellationRate: 0.5, timedOrders: 10, onTimeRate: 0.5 }, 'customer', fixedNow],
    [{ roleCompletedOrders: 50, ratingsCount: 50, effectiveRatingsCount: 14.75, ratingSum: 73.75 }, 'captain', fixedNow],
    [{ roleCompletedOrders: 20, ratingsCount: 20, effectiveRatingsCount: 7.25, ratingSum: 36.25 }, 'captain', fixedNow],
  ],
  publicTrustStats: [
    [{ completedOrders: 9, customerCompletedOrders: 4, roleCompletedOrders: 9, averageRating: 4.8, ratingsCount: 7, selfCancellations: 3, accountAgeDays: 99, trustRestrictionReason: 'secret' }],
    [{}],
  ],
  publicTrustProfile: [
    [{ score: 40, level: 'probation', label: 'تحت المتابعة', completedOrders: 12, effectiveCompletedOrders: 8, distinctCounterparties: 3, ratingsCount: 5, badges: [{ key: 'probation', label: 'تحت المتابعة', detail: 'بعد واقعة مثبتة' }], factors: [{ key: 'cancellations', label: 'الإلغاء الذاتي', value: 25, detail: '3 إلغاء' }, { key: 'incidents', label: 'وقائع مثبتة', value: 1, detail: '1 خطيرة' }], probation: { active: true, until: '2027-01-01T00:00:00.000Z', restriction: 'orders_paused', reason: 'secret', limitedPurchaseEgp: 500 } }],
    [{}],
  ],
  activityRank: [
    [{}, 'customer', fixedNow],
    [{ roleCompletedOrders: 7, effectiveCompletedOrders: 7, recentCompletedOrders90d: 3 }, 'customer', fixedNow],
    [{ roleCompletedOrders: 120, effectiveCompletedOrders: 100, lastCompletedAt: '2026-12-01T00:00:00.000Z' }, 'captain', fixedNow],
    [{ roleCompletedOrders: 20, effectiveCompletedOrders: 5 }, 'captain', fixedNow],
  ],
  captainScore: [[{}], [{ completedOrders: 49 }], [{ completedOrders: 50, ratingsCount: 10, averageRating: 5 }]],
  compareCaptainRanking: [
    [{ id: 'b', name: 'سارة أحمد', rankingScore: 90, activityRank: { weightedOrders: 60 }, stats: { completedOrders: 70, averageRating: 4.8, ratingsCount: 20 } }, { id: 'a', name: 'أحمد نصر', rankingScore: 90, activityRank: { weightedOrders: 60 }, stats: { completedOrders: 70, averageRating: 4.8, ratingsCount: 20 } }],
    [{ id: 'a', name: 'أحمد', rankingScore: 91 }, { id: 'b', name: 'سارة', rankingScore: 90, activityRank: { weightedOrders: 500 } }],
    [{ id: 'a', name: 'أحمد', rankingScore: null }, { id: 'b', name: 'سارة', rankingScore: 1 }],
    [{}, {}],
    [{ id: 'a', name: 'أحمد', rankingScore: 90, activityRank: { weightedOrders: 60 }, stats: { completedOrders: 70, averageRating: 5, ratingsCount: 50, effectiveRatingsCount: 14.75 }, trust: { adjustedRating: 4.7, effectiveRatingsCount: 14.75 } },
     { id: 'b', name: 'سارة', rankingScore: 90, activityRank: { weightedOrders: 60 }, stats: { completedOrders: 70, averageRating: 4.9, ratingsCount: 20, effectiveRatingsCount: 20 }, trust: { adjustedRating: 4.76, effectiveRatingsCount: 20 } }],
  ],
  publicCaptainRanking: [
    [{ id: 'cap-1', name: 'أحمد نصر مصطفى', phone: '01001234567', email: 'a@example.test', vehiclePlate: 'ABC123', capabilities: ['x'], notificationPreferences: { marketing: true }, stats: { completedOrders: 124, averageRating: 4.8, ratingsCount: 40, selfCancellations: 2 }, trust: { score: 92, label: 'نخبة الثقة', ratingsCount: 40, adjustedRating: 4.7, badges: [{ key: 'experienced', label: 'خبرة 50+ طلب', detail: 'private detail' }], probation: { active: true, reason: 'secret' } }, rankingScore: 92, rankingEligible: true }],
    [{}],
  ],
  publicCustomerRanking: [
    [{ id: 'cus-1', name: 'سارة أحمد علي', phone: '01001234567', banReason: 'secret', capabilities: ['x'], stats: { completedOrders: 9, customerCompletedOrders: 9, averageRating: 4.9, ratingsCount: 7 }, trust: { score: 88, label: 'موثوق', ratingsCount: 7, adjustedRating: 4.6, badges: [{ key: 'reliable', label: 'موثوق', detail: 'private' }], probation: { reason: 'secret' } }, activityRank: { level: 'steady', label: 'مستمر', completedOrders: 9, lastCompletedAt: '2026-12-31' }, rankingScore: 88 }],
    [{}],
  ],
  ratingDeadline: [['2026-12-31T10:00:00.000Z'], [null], ['not-a-date']],
  offerExpiresAt: [['2026-12-31T10:00:00.000Z'], [null], ['not-a-date']],
  isOfferExpired: [
    [{ status: 'pending', expiresAt: '2026-12-31T09:59:59.000Z' }, fixedNow],
    [{ status: 'pending', expiresAt: '2026-12-31T10:00:01.000Z' }, fixedNow],
    [{ status: 'pending', expiresAt: null }, fixedNow],
    [{ status: 'accepted', expiresAt: '2026-12-31T09:00:00.000Z' }, fixedNow],
  ],
  publicOfferCaptainName: [['أحمد نصر'], ['  سارة  '], [''], [null]],
  adminOrderActionAllowed: [
    ['cancel', 'published'], ['cancel', 'delivered'], ['cancel', 'disputed'],
    ['cancel', 'completed'], ['cancel', 'cancelled'], ['cancel', 'bogus'],
    ['reassign', 'captain_selected'], ['reassign', 'en_route_pickup'],
    ['reassign', 'arrived_pickup'], ['reassign', 'published'],
    ['reassign', 'awaiting_price_approval'], ['reassign', 'purchased_or_received'],
    ['reassign', 'delivered'], ['reassign', 'disputed'], ['reassign', 'completed'],
    ['escalate', 'published'], ['bogus', 'published'],
  ],
  orderTransitionAllowed: [
    ['customer_decision', 'awaiting_customer_approval'], ['customer_decision', 'captain_selected'],
    ['customer_decision', 'bogus'], ['party_cancel', 'awaiting_price_approval'],
    ['party_cancel', 'purchased_or_received'], ['party_cancel', 'bogus'],
    ['dispute', 'published'], ['dispute', 'delivered'], ['dispute', 'completed'],
    ['dispute', 'cancelled'], ['dispute', 'disputed'], ['dispute', 'bogus'],
    ['bogus', 'published'],
  ],
  offerUnavailableReason: [
    [{ status: 'published', captain_id: null }, 'cap-1'],
    [{ status: 'negotiating', captain_id: null }, 'cap-1'],
    [{ status: 'captain_selected', captain_id: 'cap-2' }, 'cap-1'],
    [{ status: 'en_route_customer', captain_id: 'cap-1' }, 'cap-1'],
    [{ status: 'cancelled', captain_id: 'cap-2' }, 'cap-1'],
    [{ status: 'completed', captain_id: 'cap-2' }, 'cap-1'],
    [{ status: 'disputed', captain_id: 'cap-2' }, 'cap-1'],
    [null, 'cap-1'],
  ],
  isRatingRevealed: [
    ['2026-12-31T10:00:00.000Z', 1, fixedNow],
    ['2026-12-31T10:00:00.000Z', 2, fixedNow],
    ['2026-12-24T10:00:00.000Z', 1, fixedNow],
    [null, 1, fixedNow],
  ],
  validateRatingInput: [
    [{ stars: 5, tags: ['الالتزام', 'الالتزام'], comment: '  ممتاز  ' }],
    [{ stars: 0 }],
    [{ stars: 5, tags: ['غير معروف'] }],
    [{ stars: 5, tags: 'الالتزام' }],
    [{ stars: 5, comment: 'ن'.repeat(501) }],
    [{ stars: 5, comment: 42 }],
    [{ stars: 1, comment: 'تعامل شرموطة' }],
    [{ stars: 5, comment: 'كلمني 01001234567' }],
    [{ stars: 4, comment: 'تعامل محترم ووصل في معاده' }],
  ],
  filterRatingComment: [['تعامل كويس'], ['fuck this'], ['ششرموووطة'], ['زور www.example.com'], [null], ['']],
  customerScore: [[{}], [{ roleCompletedOrders: 3 }], [{ customerCompletedOrders: 30, ratingsCount: 5, averageRating: 4 }]],
  normalizeArabicSearch: [['  إلْغَــاءُ   الإعْفَاءِ ٥٠٪ '], ['مؤسسةٌ علىٰ مسؤولية'], ['كُوبُونات، صلاحيّة!'], ['۰۱۲۳'], [''], [null]],
  arabicSearchSql: [['o.details'], ['o.id']],
  normalizeNotificationPreferences: [[null], ['not-json'], [{ support: false, marketing: true, quietHours: 'yes' }], ['{"rewards":false}']],
  validateNotificationPreferencesInput: [[{ support: false }], [{ orders: false }], [{ rewards: 'no' }], [null], [[]]],
  notificationCategory: [['عرض جديد على طلبك', 'ord_1'], ['رد من خدمة العملاء', null], ['تم تفعيل الكوبون', null], ['عرض خاص', null], ['تم توثيق حسابك', null], ['رد من خدمة العملاء', 'ord_1'], ['إعفاء من رسوم المنصة', 'ord_1'], ['عرض خاص', 'ord_1'], ['اتعينت على طلب من خدمة العملاء', 'ord_1'], ['مراجعة دعم على التسليم', 'ord_1']],
  notificationQuietEndsAt: [[new Date('2026-12-31T20:30:00.000Z')], [new Date('2026-12-31T10:00:00.000Z')], [new Date('2026-07-15T20:30:00.000Z')]],
  cairoDayStartUtc: [[fixedNow], [new Date('2026-07-15T21:30:00.000Z')], ['not-a-date']],
  accountSectionsForRole: [['customer'], ['captain'], ['support'], ['admin'], ['developer'], ['castle'], [null], ['']],
  maskPhone: [['01001234567'], ['+201001234567'], ['٠١٠٠١٢٣٤٥٦٧'], ['google:abc'], ['deleted:abc'], ['123'], [''], [null]],
  sanitizeMetadata: [
    [{ reason: 'اتصل 01001234567 أو a@example.test', managerNote: 'مرجع 123456789012', phone: '0100', code: 'SECRET', couponCode: 'X', transferReference: 'T', idempotencyKey: 'k', amount: 10, nested: { email: 'a@example.test', status: 'ok' } }],
    [{ reason: 'سبب', managerNote: 'ملاحظة', by: 'usr_1', userId: 'usr_2', amount: 10 }, { forExport: true }],
    [null], ['x'], [[]],
  ],
  exportCompletenessMeta: [[{ orders: 2, ledger: 3 }, 1000]],
  notificationPushDecision: [
    [{ category: 'orders', preferences: { support: false, rewards: false, marketing: false }, now: new Date('2026-12-31T20:30:00.000Z'), todayNonEssentialCount: 99 }],
    [{ category: 'account', preferences: { support: false }, now: new Date('2026-12-31T20:30:00.000Z') }],
    [{ category: 'support', preferences: { support: false }, now: fixedNow }],
    [{ category: 'marketing', preferences: {}, now: fixedNow }],
    [{ category: 'rewards', preferences: {}, now: new Date('2026-12-31T20:30:00.000Z') }],
    [{ category: 'rewards', preferences: { quietHours: false }, now: new Date('2026-12-31T20:30:00.000Z'), todayNonEssentialCount: 6 }],
    [{ category: 'rewards', preferences: {}, now: fixedNow, recentNonEssentialAt: '2026-12-31T09:55:00.000Z' }],
    [{ category: 'rewards', preferences: {}, now: fixedNow, recentNonEssentialAt: '2026-12-31T09:40:00.000Z' }],
    [{ category: 'orders', title: 'عرض جديد على طلبك', now: fixedNow, recentOrderPushAt: '2026-12-31T09:59:30.000Z', orderPushCount: 1 }],
    [{ category: 'orders', title: 'عرض جديد على طلبك', now: fixedNow, orderPushCount: 20 }],
    [{ category: 'orders', title: 'اكتمل الطلب', now: fixedNow, recentOrderPushAt: '2026-12-31T09:59:30.000Z', orderPushCount: 99 }],
    [{ category: 'support', preferences: {}, now: fixedNow, recentSupportPushAt: '2026-12-31T09:59:30.000Z' }],
  ],
};

for (const [name, argSets] of Object.entries(cases)) {
  assert.equal(typeof domain[name], 'function', `domain drift: ${name} is not a Node domain function`);
  assert.equal(typeof worker[name], 'function', `domain drift: ${name} is not a Worker domain function`);
  argSets.forEach((args, index) => {
    same(`${name} case ${index + 1}`, domain[name](...clone(args)), worker[name](...clone(args)));
  });
}

// Image metadata stripping returns Uint8Array; compare exact bytes.
const jpegWithExif = new Uint8Array([0xff,0xd8,0xff,0xe1,0x00,0x0e,0x45,0x78,0x69,0x66,0x00,0x00,0x47,0x50,0x53,0x21,0x31,0x32,0xff,0xda,0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00,0x11,0xff,0x00,0x22,0xff,0xd9]);
same('sanitizeRasterImageBytes jpeg', [...domain.sanitizeRasterImageBytes(jpegWithExif, 'image/jpeg')],
  [...worker.sanitizeRasterImageBytes(jpegWithExif, 'image/jpeg')]);
same('sanitizeRasterImageBytes malformed', domain.sanitizeRasterImageBytes(new Uint8Array([1,2]), 'image/png'),
  worker.sanitizeRasterImageBytes(new Uint8Array([1,2]), 'image/png'));

// validatePin mutates its errors array; compare result + errors together.
const pinCases = [
  [{ pickupLat: 30.5, pickupLng: 31.5, pickupAccuracy: 20, pickupPinConfirmed: true }, 'pickup', 'الاستلام'],
  [{ pickupLat: 30.5, pickupLng: 31.5 }, 'pickup', 'الاستلام'],
  [{}, 'dropoff', 'التسليم'],
  [{ dropoffAccuracy: 10 }, 'dropoff', 'التسليم'],
  [{ dropoffLat: 0, dropoffLng: 0, dropoffPinConfirmed: true }, 'dropoff', 'التسليم'],
  [{ dropoffLat: 30.5, dropoffLng: 31.5, dropoffAccuracy: 100001, dropoffPinConfirmed: 'true' }, 'dropoff', 'التسليم'],
];
pinCases.forEach(([input, prefix, label], index) => {
  const nodeErrors = []; const workerErrors = [];
  const nodeResult = domain.validatePin(clone(input), prefix, label, nodeErrors);
  const workerResult = worker.validatePin(clone(input), prefix, label, workerErrors);
  same(`validatePin case ${index + 1}`, { result: nodeResult, errors: nodeErrors }, { result: workerResult, errors: workerErrors });
});

console.log(`domain parity ok (${checks} comparisons)`);
