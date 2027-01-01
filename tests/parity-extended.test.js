'use strict';
// Extended parity guard (scripts/check-parity-extended.mjs): the real
// sources must pass, and a single-copy mutation in each guarded area —
// server/worker constants, app interface copies, schema shape, fee-tier
// seeds — must be caught with a drift naming that area. Mutations run on
// in-memory copies only; no project file is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const sources = () => ({
  serverSource: read('src/server.js'),
  workerSource: read('worker/src/index.js'),
  domainSource: read('src/domain.js'),
  appSource: read('public/app.js'),
  pgSchema: read('db/schema.sql'),
  workerSchema: read('worker/schema.sql'),
  packageVersion: JSON.parse(read('package.json')).version,
});

let guard;
test.before(async () => { guard = await import('../scripts/check-parity-extended.mjs'); });

const driftsFor = (mutate) => {
  const input = sources();
  mutate(input);
  return guard.runParityChecks(input).drifts;
};
const expectDrift = (mutate, pattern) => {
  const drifts = driftsFor(mutate);
  assert.ok(drifts.some((d) => pattern.test(d)),
    `expected drift matching ${pattern}, got:\n${drifts.join('\n') || '(none)'}`);
};

test('extended parity: real sources pass with broad coverage', () => {
  const { drifts, comparisons } = guard.runParityChecks(sources());
  assert.deepEqual(drifts, []);
  assert.ok(comparisons >= 400, `only ${comparisons} comparisons`);
});

test('extended parity: server/worker constant drift is caught', () => {
  expectDrift((s) => {
    s.workerSource = s.workerSource.replace(
      "login: { limit: 20, windowMs: 15 * 60 * 1000 }",
      "login: { limit: 21, windowMs: 15 * 60 * 1000 }");
  }, /RATE_LIMITS differs/);
  expectDrift((s) => {
    s.serverSource = s.serverSource.replace(
      "'fees.adjust','تعديل رسم طلب','الرسوم'",
      "'fees.adjust','تعديل رسم طلب','رسوم'");
  }, /CAPABILITY_CATALOG differs/);
  // A constant becoming environment-derived on one side is drift, not a skip.
  expectDrift((s) => {
    s.workerSource = s.workerSource.replace(
      'const MAX_SESSIONS_PER_USER = 10;',
      'const MAX_SESSIONS_PER_USER = Number(env.MAX_SESSIONS_PER_USER || 10);');
  }, /MAX_SESSIONS_PER_USER is a pure constant on one side/);
});

test('extended parity: app interface copy drift is caught', () => {
  expectDrift((s) => {
    s.appSource = s.appSource.replace(
      "const SUPPORT_DEFAULT_CAPABILITIES = ['dashboard.view'",
      "const SUPPORT_DEFAULT_CAPABILITIES = ['dashboard.view','system.manage'");
  }, /SUPPORT_DEFAULT_CAPABILITIES differs/);
  expectDrift((s) => {
    s.appSource = s.appSource.replace(
      "['vehicle_photo', 'صورة الوسيلة ', 'صورة واضحة لوسيلتك من بره'],",
      "['vehicle_photo', 'صورة الوسيلة ', 'صورة واضحة لوسيلتك من بره'], ['passport', 'جواز السفر'],");
  }, /captain document required types differs/);
  expectDrift((s) => {
    s.appSource = s.appSource.replace('microbus: 14', 'microbus: 15');
  }, /vehicle capacity copy \d+ differs/);
  expectDrift((s) => {
    s.appSource = s.appSource.replace(
      '<input id="proposed-fare" name="proposedFare" type="number" min="30"',
      '<input id="proposed-fare" name="proposedFare" type="number" min="25"');
  }, /proposed-fare input limits differs/);
  expectDrift((s) => {
    s.appSource = s.appSource.replace(
      'أجرة من 50 جنيهًا وأقل من 101 جنيه: رسوم المنصة 10 جنيهات',
      'أجرة من 50 جنيهًا وأقل من 101 جنيه: رسوم المنصة 12 جنيهًا');
  }, /captain-guide fee tiers differs/);
  expectDrift((s) => {
    s.appSource = s.appSource.replace(/إعفاء رسوم 15 طلب/g, 'إعفاء رسوم 10 طلب');
  }, /referral exempt orders copy says 10/);
});

test('extended parity: schema and seed drift is caught', () => {
  expectDrift((s) => {
    s.pgSchema = s.pgSchema.replace("('tier_default_50_100',50,100,10,TRUE", "('tier_default_50_100',50,100,12,TRUE");
  }, /seed: db\/schema\.sql fee_tiers seed differs/);
  expectDrift((s) => {
    s.workerSchema = s.workerSchema.replace("('tier_default_101_200',101,200,15,1", "('tier_default_101_200',101,200,15,0");
  }, /seed: worker\/schema\.sql fee_tiers seed differs/);
  expectDrift((s) => {
    s.pgSchema = s.pgSchema.replace('assigned_to TEXT REFERENCES users(id), assigned_at TIMESTAMPTZ,', '');
  }, /complaints columns differ/);
  expectDrift((s) => {
    s.workerSchema = s.workerSchema.replace(
      "CHECK(trust_restriction IN ('none','monitoring','limited_value','orders_paused'))", '');
  }, /users\.trust_restriction CHECK enum differs/);
  expectDrift((s) => {
    s.pgSchema = s.pgSchema.replace(
      'CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings(ratee_id);', '');
  }, /index coverage index ratings\(ratee_id\)/);
  expectDrift((s) => {
    s.workerSchema = s.workerSchema.replace(
      "'national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','profile_photo','national_id'",
      "'national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo','driver_operation_card','vehicle_operation_permit','national_id'");
  }, /captain_documents\.document_type/);
});

test('extended parity: domain constant drift reaches app and seeds', () => {
  // Changing DEFAULT_FEE_TIERS in domain alone must fail against the
  // schema seeds and the captain-guide copy, not ship silently.
  const drifts = driftsFor((s) => {
    s.domainSource = s.domainSource.replace(
      '{ minFare: 50, maxFare: 100, fee: 10 }',
      '{ minFare: 50, maxFare: 100, fee: 12 }');
  });
  assert.ok(drifts.some((d) => /fee_tiers seed differs/.test(d)), drifts.join('\n'));
  assert.ok(drifts.some((d) => /captain-guide fee tiers differs/.test(d)), drifts.join('\n'));
});
