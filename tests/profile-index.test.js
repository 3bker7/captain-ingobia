const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
const profile = app.slice(app.indexOf('function profileView()'), app.indexOf('function adminView()'));
test('profile is short grouped index, forms in subviews', () => {
  for (const t of ['الحساب','النشاط والدعم','المساعدة والسياسات','بياناتي','عناويني','الركاب المحفوظين','الإشعارات','شكاواي','الثقة','تنزيل بياناتي','تسجيل الخروج']) assert.ok(profile.includes(t), t);
  for (const form of ['customer-profile-form','verification-form','saved-address-form','saved-passenger-form','delete-account-form']) assert.ok(!profile.includes(form), form);
  assert.ok(!profile.includes("menuRow('privacy'")); assert.ok(!profile.includes("menuRow('accountDeletion'"));
});
test('captain order and subviews registered, bell direct', () => {
  const order = ['بياناتي والتحقق','كود الدعوة','أرباحي ونقاطي','الإشعارات','شكاواي','الثقة','المساعدة والسياسات','downloadRow'];
  let at = profile.indexOf("role === 'captain'"); for (const t of order) { const i = profile.indexOf(t, at); assert.ok(i > at, t); at = i; }
  for (const v of ['profileData','profileAddresses','profilePassengers','notifications','myComplaints','myTrust','referral','helpPolicies','privacyData']) assert.ok(app.includes(`${v}:`), v);
  assert.ok(app.includes('data-view="notifications" aria-label="الإشعارات'));
  assert.ok(app.includes('roleSwitcherCard()')); assert.ok(app.includes("menuRow('admin'"));
});
