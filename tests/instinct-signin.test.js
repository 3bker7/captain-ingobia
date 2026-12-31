const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('public/app.js', 'utf8');
const css = fs.readFileSync('public/styles.css', 'utf8');
const auth = app.slice(app.indexOf('function authView()'), app.indexOf('const passengerPresets'));

test('sign-in shows services before role, then one clear Google button', () => {
  assert.ok(auth.indexOf('auth-services') < auth.indexOf('roleChoice()'));
  assert.ok(auth.indexOf('roleChoice()') < auth.indexOf('googleButton()'));
  for (const s of ['وصلني', 'اشتريلي', 'وصّل حاجة']) assert.match(auth, new RegExp(s));
  assert.equal((auth.match(/googleButton\(\)/g) || []).length, 1);
  assert.match(auth, /الدخول بـGoogle بس/);
  // No fake alternative sign-in: the only password field on the screen
  // is inside the collapsed ban-appeal form (ownership proof for a
  // suspended account), never a sign-in form.
  assert.equal((auth.match(/type="password"/g) || []).length, 1);
  assert.ok(auth.indexOf('auth-appeal') < auth.indexOf('type="password"'));
  assert.doesNotMatch(auth, /type="email"/);
  assert.match(css, /\.auth-services\{[^}]*grid-template-columns:repeat\(3/);
});

test('captain benefit comes before documents, documents are after sign-in', () => {
  assert.ok(auth.indexOf('تقبل أجرة العميل أو تفاوض عليها') < auth.indexOf('المستندات بعد الدخول'));
  assert.match(auth, /القبول المباشر مجاني، ورسوم المنصة بعد إتمام الطلب بس/);
});

test('cancel/failure repaint in place without scroll/focus jump, role kept', () => {
  assert.match(app, /function showAuthWithoutJump\(\) \{[\s\S]*?if \(state\.view === 'auth'\) render\(false\);[\s\S]*?else setView\('auth'\);/);
  assert.equal((app.match(/showAuthWithoutJump\(\)/g) || []).length >= 4, true); // def + fail + cancel + catch
  assert.match(auth, /اختيارك \(.*\) زي ما هو، جرب نفس زر Google تاني/);
});
