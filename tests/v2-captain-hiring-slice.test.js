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

test('v2 captain: home and account open the application, not the old site', () => {
  assert.match(html, /id="captainBtn"/);
  assert.match(html, /id="captainRegion"/);
  assert.match(html, /id="hiringRegion"/);
  assert.match(app, /openCaptain/);
  assert.match(app, /accountCaptain/);
  assert.match(app, /wantedView === 'captain'/);
  assert.match(app, /wantedView === 'hiring'/);
});

test('v2 captain: three short steps with every owner-named document slot', () => {
  assert.equal(copy['captain.step1'], 'بياناتك ووسيلتك');
  assert.equal(copy['captain.doc.idFront'], 'بطاقة أمام');
  assert.equal(copy['captain.doc.idBack'], 'بطاقة خلف');
  assert.equal(copy['captain.doc.selfieFront'], 'سيلفي أمام');
  assert.equal(copy['captain.doc.selfieRight'], 'سيلفي يمين');
  assert.equal(copy['captain.doc.selfieLeft'], 'سيلفي شمال');
  assert.equal(copy['captain.doc.profilePhoto'], 'صورة شخصية');
  for (const type of ['national_id_front', 'national_id_back', 'selfie_front',
    'selfie_right', 'selfie_left', 'driving_license', 'vehicle_license',
    'vehicle_photo', 'profile_photo']) {
    assert.ok(app.includes(`type: '${type}'`), type);
  }
  assert.match(app, /captain\.photoPublic/);
  assert.match(app, /captain\.photoHidden/);
  assert.match(app, /\/api\/me\/profile-presentation/);
});

test('v2 captain: preview, replace, delete and no incomplete submission', () => {
  assert.match(app, /doc-preview/);
  assert.match(app, /captain\.doc\.replace/);
  assert.match(app, /data-doc-delete/);
  assert.match(app, /method: 'DELETE'/);
  assert.match(app, /missingCaptainDocs/);
  assert.match(copy['captain.missingPrefix'], /لسه ناقص/);
  const submit = app.slice(app.indexOf('function submitCaptain()'),
    app.indexOf('var hiringState'));
  assert.ok(submit.indexOf('missingCaptainDocs') < submit.indexOf('/api/me/verification'),
    'missing guard runs before the server submission');
  assert.match(app, /2000000/);
  assert.ok(!/localStorage\.setItem\([^)]*preview/.test(app),
    'document previews are never stored on the device');
});

test('v2 captain: same server contracts, role switch, verified never reset', () => {
  assert.match(app, /\/api\/me\/documents/);
  assert.match(app, /\/api\/me\/verification/);
  assert.match(app, /\/api\/me\/active-role/);
  assert.match(app, /grantedRoles/);
  const submit = app.slice(app.indexOf('function submitCaptain()'),
    app.indexOf('var hiringState'));
  assert.match(submit, /verificationStatus === 'verified'\) return null/);
});

test('v2 hiring: search, documents only by capability, audited image on demand', () => {
  assert.equal(copy['hiring.title'], 'طلبات توظيف كابتن');
  assert.match(app, /section=captain-applications/);
  assert.match(app, /hiringSearchMatch/);
  assert.match(app, /hasCap\('documents\.view'\)/);
  assert.match(app, /hasCap\('documents\.review'\)/);
  assert.match(app, /\/api\/admin\/documents\//);
  assert.match(app, /safeDocImage/);
  assert.match(app, /documentsHidden/);
});

test('v2 hiring: قبول وتعيين always visible, disabled with reason, named confirm', () => {
  assert.equal(copy['hiring.acceptAppoint'], 'قبول وتعيين');
  assert.match(app, /data-accept-appoint/);
  assert.match(app, /acceptDisabled/);
  assert.match(copy['hiring.acceptDisabled'], /بعد قبول كل المستندات/);
  assert.match(app, /hiring\.confirmPrefix/);
  assert.match(app, /data-confirm-appoint/);
  assert.match(app, /\/verify/);
  assert.match(copy['hiring.appointed'], /إشعار/);
});

test('v2 captain/hiring states and layout: loading first, empty last, 320px fit', () => {
  assert.match(copy['captain.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['hiring.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(app, /error: Boolean\(s\.error\) && !s\.data/);
  assert.match(app, /loading: s\.loading && !s\.data/);
  assert.match(app, /empty: Boolean\(filtered && !filtered\.length\)/);
  assert.match(css, /\.doc-choose\{[\s\S]*?min-height:48px/);
  assert.match(css, /\.doc-preview\{[\s\S]*?max-width|width:100%/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.ok(!/100vw/.test(css));
});
