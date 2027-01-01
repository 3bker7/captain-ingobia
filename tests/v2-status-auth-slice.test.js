'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copy = require(path.join(root, 'public/v2/copy.js'));
const html = fs.readFileSync(path.join(root, 'public/v2/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/v2/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/v2/styles.css'), 'utf8');
const domain = fs.readFileSync(path.join(root, 'src/domain.js'), 'utf8');

test('v2 auth: one choice then Google only, no fields on the sign-in screen', () => {
  assert.equal(copy['auth.wantOrder'], 'عايز أطلب');
  assert.equal(copy['auth.wantCaptain'], 'عايز أشتغل كابتن');
  assert.equal(copy['auth.google'], 'تسجيل الدخول باستخدام Google');
  assert.match(html, /id="authRegion"/);
  assert.match(html, /\/google-auth\.js/);
  assert.match(html, /\/firebase-config\.js/);
  const authRender = app.slice(app.indexOf('function renderAuth()'), app.indexOf('function openAuth'));
  assert.ok(!/<input|<textarea|<select/.test(authRender), 'no fields on sign-in screen');
  assert.match(authRender, /authChoice \? '' : ' disabled'/);
});

test('v2 auth: cancel is silent, failure is short, draft and choice survive', () => {
  assert.match(app, /auth\/popup-closed-by-user/);
  assert.match(app, /isGoogleCancel\(err\)/);
  assert.match(copy['auth.failed'], /مكتملش/);
  assert.match(app, /ingobia-v2-auth-choice/);
  assert.match(app, /saveDraft\(\);\n    renderAuth\(\);/);
  assert.match(app, /returnAfterAuth === 'order'/);
  // Stored-nonce gate: a crafted URL marker alone exchanges nothing.
  assert.match(app, /validPending/);
  assert.match(app, /urlAttempt !== pending\.attemptId/);
});

test('v2 auth: session persists by cookie refresh, only session-end codes clear it', () => {
  assert.match(app, /\/api\/auth\/refresh/);
  assert.match(app, /SESSION_END_CODES/);
  assert.match(app, /account_banned/);
  assert.ok(!/origin_not_allowed/.test(app.split('SESSION_END_CODES =')[1].split(']')[0]));
  assert.match(app, /credentials: 'include'/);
  assert.ok(!/localStorage\.setItem\('ingobia_token'/.test(app), 'access token never stored');
  // A different account on the same phone never inherits the draft.
  assert.match(app, /ingobia-v2-user-id/);
});

test('v2 status: every server order status has plain copy and a stage', () => {
  const statuses = domain.match(/const ORDER_STATUSES = \[([\s\S]*?)\];/)[1]
    .match(/'([a-z_]+)'/g).map((s) => s.replace(/'/g, ''));
  assert.ok(statuses.length >= 14);
  for (const status of statuses) {
    assert.ok(app.includes(`${status}: 'status.`), `missing copy mapping for ${status}`);
  }
  for (const key of ['status.stage1', 'status.stage2', 'status.stage3', 'status.stage4', 'status.stage5']) {
    assert.ok(copy[key], key);
  }
  assert.match(app, /orders\.lastUpdate/);
  assert.match(copy['status.loading'], /جاري التحميل، يرجى الانتظار/);
  for (const value of Object.values(copy)) {
    assert.ok(!/خريطة مباشرة|وقت وصول متوقع|هيوصل في/.test(value), value);
  }
});

test('v2 status: offers decidable, support box real, no instant-reply promise', () => {
  assert.match(app, /\/accept-offer/);
  assert.match(app, /\/reject-offer/);
  assert.match(app, /busyOffer/);
  assert.equal(copy['support.callUs'], 'كلّمنا');
  assert.match(app, /\/api\/support\/threads/);
  assert.ok(!/فورًا|في الحال|رد فوري/.test(copy['support.sent']));
  assert.match(copy['support.failed'], /محفوظ/);
});

test('v2 orders: empty only after a successful empty answer, error keeps content', () => {
  assert.match(app, /empty: Boolean\(s\.rows && !s\.rows\.length\)/);
  assert.match(app, /error: Boolean\(s\.error\) && !s\.rows/);
  assert.match(app, /loading: s\.loading && !s\.rows/);
  assert.match(copy['orders.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(app, /15000/);
});

test('v2 status/auth layout: touch targets, stages fit 320px, motion short', () => {
  assert.match(css, /\.auth-choice\{min-height:76px\}/);
  assert.match(css, /\.order-card\{[\s\S]*?min-height:76px/);
  assert.match(css, /\.stage-list\{[\s\S]*?repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.ok(!/100vw/.test(css));
});
