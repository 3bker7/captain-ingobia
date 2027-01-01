'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..');const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const app=read('public/app.js');
test('review4 app name, compact home links, true safety copy',()=>{
 assert.equal(JSON.parse(read('capacitor.config.json')).appName,'انجوبيا');
 assert.match(read('android/app/src/main/res/values/strings.xml'),/<string name="app_name">انجوبيا<\/string>/);
 assert.match(app,/class="home-links"[\s\S]*أفضل الكباتن[\s\S]*الثقة والأمان[\s\S]*التطبيق/);
 assert.match(app,/الثقة والأمان — إزاي بنحميك/);
 assert.match(app,/لا يستقبل الطلبات قبل مراجعة هويته/);
 assert.match(app,/complaintSlaHours \|\| 72/);
 assert.match(app,/كود تأكيد[\s\S]*4 أرقام/); // delivery code is implemented now
 assert.match(app,/تأكيد الموقع/);assert.match(app,/موقع الاستلام متأكد/);assert.match(app,/موقع الاستلام تقريبي/);
 assert.doesNotMatch(app,/الدبابيس|الاستلام مؤكد/);
 assert.match(app,/مش هنشوف كلمة مرورك/);
 assert.doesNotMatch(app,/عندك حساب؟ اختر نفس نوع الحساب وكمل/); // owner copy audit: repeated
 assert.match(app,/أكتر من 105 ج/);
 assert.match(app,/إصدار 1\.3 · 4\.7 ميجابايت · 31 ديسمبر 2026/);
});
