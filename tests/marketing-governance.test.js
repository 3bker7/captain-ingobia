'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker/src/index.js'), 'utf8');

const DAY = 24 * 60 * 60 * 1000;
const decisionSource = app.slice(
  app.indexOf('const MARKETING_PROMPT_LIMITS'),
  app.indexOf('function marketingPromptKey'),
);
const { MARKETING_PROMPT_LIMITS, marketingPromptDecision } = new Function(
  `${decisionSource}; return { MARKETING_PROMPT_LIMITS, marketingPromptDecision };`,
)();

test('marketing bounds: 3 impressions, 7-day gap, 14 quiet days, permanent hide', () => {
  assert.deepEqual({ ...MARKETING_PROMPT_LIMITS }, {
    maxImpressions: 3,
    minGapMs: 7 * DAY,
    quietMs: 14 * DAY,
  });
  const now = Date.UTC(2026, 11, 31, 12);
  assert.equal(marketingPromptDecision(null, now), true);
  assert.equal(marketingPromptDecision({}, now), true);
  assert.equal(marketingPromptDecision({ impressions: 2, lastShownAt: now - 7 * DAY }, now), true);
  assert.equal(marketingPromptDecision({ impressions: 3, lastShownAt: now - 30 * DAY }, now), false);
  assert.equal(marketingPromptDecision({ impressions: 1, lastShownAt: now - 7 * DAY + 1 }, now), false);
  assert.equal(marketingPromptDecision({ impressions: 1, lastShownAt: now - 30 * DAY, quietUntil: now + 1 }, now), false);
  assert.equal(marketingPromptDecision({ impressions: 1, lastShownAt: now - 30 * DAY, quietUntil: now }, now), true);
  assert.equal(marketingPromptDecision({ hiddenForever: true }, now), false);
  assert.equal(marketingPromptDecision({ hiddenForever: true, impressions: 0 }, now + 365 * DAY), false);
});

test('marketing card is one quiet low-home card with real user choices', () => {
  const card = app.slice(app.indexOf('function marketingPromptCard()'), app.indexOf('function marketingPromptChoice'));
  assert.match(card, /state\.view !== 'home'/);
  assert.match(card, /ownActiveOrders\(\)\.length/);
  assert.match(card, /profileIncomplete\(\)/);
  assert.match(card, /androidUpdate\(\)/);
  assert.match(card, /installPromptEligible\(\)/);
  assert.match(card, /shown:any:/);
  for (const action of ['marketing-open', 'marketing-quiet', 'marketing-hide']) {
    assert.match(app, new RegExp(`data-action="${action}"`));
    assert.match(app, new RegExp(`action === '${action}'`));
  }
  assert.match(app, /مش دلوقتي/);
  assert.match(app, /مش عايز أشوف ده تاني/);
  assert.match(app, /hiddenForever: true/);
  assert.match(app, /quietUntil: Date\.now\(\) \+ MARKETING_PROMPT_LIMITS\.quietMs/);
  // Profile routes remain available after any hide/quiet choice.
  assert.match(app, /menuRow\('referral', 'gift', 'كود الدعوة'/);
  assert.match(app, /menuRow\('coupons', 'ticket', 'الكوبونات'/);
  assert.match(css, /\.marketing-actions button\{min-height:44px\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.marketing-card/);
});

test('coupon marketing never calls the reward a price discount', () => {
  const card = app.slice(app.indexOf('function marketingPromptCard()'), app.indexOf('function marketingPromptChoice'));
  assert.match(card, /رصيد الأجرة تتحمله المنصة ولا ينقص أجرة الكابتن/);
  assert.doesNotMatch(card, /خصم|discount|percent/i);
  assert.doesNotMatch(app, /percent_discount|percentage_discount|خصم \d+٪|خصم \d+%/);
});

test('referral is never rejected for a shared device or network', () => {
  const card = app.slice(app.indexOf('function marketingPromptCard()'), app.indexOf('function marketingPromptChoice'));
  assert.match(card, /إعفاء رسوم 15 طلب/);
  assert.doesNotMatch(card, /جهاز|شبكة|IP/);
  for (const source of [server, worker]) {
    const start = source.indexOf('referralRiskSignals(referrer, captain)');
    assert.ok(start >= 0, 'referral risk function missing');
    const risk = source.slice(start, start + 5000);
    assert.doesNotMatch(risk, /device|fingerprint|userAgent|user-agent|ip_address|network/i);
  }
  assert.match(server, /shared IP\/network or device is NEVER a/);
});
