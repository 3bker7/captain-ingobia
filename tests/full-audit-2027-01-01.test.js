'use strict';
/* Owner full audit 2027-01-01 17:35: logout trap, coupon code in audit
   metadata, JWT null 500, verifyPassword throw, fee fractional gap
   above 200, trust cancellation role pollution, dead toast close,
   captain photo logic, auth proxy framing, copy repetition. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const server = read('src/server.js');
const worker = read('worker/src/index.js');
const domain = read('src/domain.js');

test('logout: transient failure signs out locally with tombstone, boot finishes server logout first', () => {
  assert.match(app, /LOGOUT_PENDING_KEY/);
  assert.doesNotMatch(app, /لسه مسجل دخولك/);
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('async function loadMe'));
  assert.ok(boot.indexOf('LOGOUT_PENDING_KEY') < boot.indexOf('loadMe({ retries: 2 })'));
  assert.match(app, /user: safeStorageGet\(LOGOUT_PENDING_KEY\) \? null : cachedProfile/);
});

test('coupon code never lands in audit metadata (Node + Worker scrub)', () => {
  for (const src of [domain, worker]) assert.match(src, /'couponcode', 'code', 'coupon',/);
});

test('JWT null header/payload is auth error, not 500 (Node + Worker)', () => {
  assert.match(read('src/firebase-auth.js'), /Array\.isArray\(header\)/);
  assert.match(worker, /Array\.isArray\(header\)/);
});

test('verifyPassword rejects foreign/malformed hashes without throwing', () => {
  assert.match(server, /scheme !== 'scrypt'/);
  assert.match(server, /actual\.length === expectedBuf\.length/);
});

test('fee tiers: fractional fare between adjacent tiers above 200 is covered', () => {
  for (const src of [domain, worker]) assert.doesNotMatch(src, /amount < sorted\[i \+ 1\]\.minFare && amount <= 200/);
});

test('trust cancellations are role-scoped, staff cancels do not pollute', () => {
  assert.match(server, /captain_self_cancelled/);
  assert.match(worker, /captain_self_cancelled/);
  assert.doesNotMatch(server, /cancelled_by=u\.id AND status='cancelled'\) self_cancelled/);
  assert.doesNotMatch(worker, /cancelled_by=u\.id AND status='cancelled'\) self_cancelled/);
});

test('toast close button is tappable; captain photo shows unless hidden', () => {
  assert.match(css, /#toast\.show\{[^}]*pointer-events:auto/);
  assert.match(app, /const photoHidden = person\?\.profilePhotoVisibility === 'hidden'/);
  assert.doesNotMatch(app, /person\?\.profilePhoto \|\| person\?\.profilePhotoDataUrlVisibility/);
});

test('auth proxy keeps same-origin framing protection', () => {
  const proxy = read('functions/__/auth/[[path]].js');
  assert.match(proxy, /frame-ancestors 'self'/);
  assert.match(proxy, /SAMEORIGIN/);
  assert.doesNotMatch(proxy, /delete\('x-frame-options'\)/);
});

test('copy audit: repeated explanations removed', () => {
  for (const gone of ['وصلني في 5 لمسات', 'home-search-hint', 'home-assurance',
    'دي خدمات انجوبيا، وبعدها', 'بيتبع وضع جهازك تلقائيًا',
    'راجع المتقدمين وصورهم واعتمدهم', 'المستندات المطلوبة للتحقق أربعة']) {
    assert.ok(!app.includes(gone), `removed: ${gone}`);
  }
  assert.match(app, /بطاقة الهوية: وجه وظهر/);
});

test('publish hygiene: sensitive artifacts ignored, docker context trimmed', () => {
  const gi = read('.gitignore');
  for (const x of ['.deploy-backup.sql', 'previous-release.json', '*.tar.gz']) assert.ok(gi.includes(x), x);
  assert.ok(read('.dockerignore').includes('data'));
  assert.doesNotMatch(read('android/app/src/main/res/xml/file_paths.xml'), /external-path/);
  assert.doesNotMatch(read('android/app/src/main/res/xml/config.xml'), /access origin="\*"/);
});
