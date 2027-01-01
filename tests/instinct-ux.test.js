'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..');const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const css=read('public/styles.css');const app=read('public/app.js');

function lum(hex) {
  const h = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('instinct UX: وصلني contrast >= 4.5 in light and dark', () => {
  for (const [fg, bg] of [
    ['#ffffff', '#065f53'], ['#ffffff', '#087f6f'],
    ['#f3f6f4', '#163a30'], ['#f3f6f4', '#123f35'],
    ['#c9dcd4', '#163a30'], ['#c9dcd4', '#123f35'], ['#8fe3d0', '#163a30'],
  ]) assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} = ${contrast(fg, bg)}`);
  assert.match(css, /:root\[data-theme="dark"\] \.hero-actions\.three \.hero-action\.hero-ride\{background:linear-gradient\(120deg,#163a30/);
});

test('instinct UX: secondary text contrast and size', () => {
  assert.ok(contrast('#4d5f59', '#f7f3ea') >= 4.5);
  assert.ok(contrast('#c2d0c9', '#121a18') >= 4.5);
  assert.match(css, /body\{font-size:1\.0625rem;line-height:1\.7\}/);
  assert.match(css, /\.one-line[^{]*\{font-size:\.94rem/);
});

test('instinct UX: bottom nav cannot cover step 3 last field', () => {
  assert.match(css, /--safe-bottom:calc\(var\(--bottom-bar\) \+ 56px \+ env\(safe-area-inset-bottom/);
  assert.match(css, /\.wrap\{padding-bottom:var\(--safe-bottom\)\}/);
  assert.match(css, /scroll-padding-bottom:calc\(168px/);
  assert.match(css, /\.sticky-actions\{bottom:calc\(84px \+ env\(safe-area-inset-bottom/);
});

test('instinct UX: auth fills space, step3 grouped with sticky total, rich home kept', () => {
  assert.match(app, /auth-benefits/);
  assert.match(css, /\.auth-wrap\{background:var\(--surface\)/);
  assert.match(app, /step-group-title"><span>1<\/span> المبلغ/);
  assert.match(app, /step-group-title"><span>3<\/span> الملخص/);
  assert.match(app, /id="sticky-total"/);
  assert.match(app, /getElementById\('sticky-total'\)/);
  for (const kept of ['home-search', 'hero-ride', 'shortcut-row', 'home-links']) assert.match(app, new RegExp(kept));
});

test('instinct UX ideas: ride fast path, free accept, one support box, local admin search', () => {
  // Ride: defaults stay ready and the next actions name their destination;
  // safety confirmations are disclosed instead of a false always-5 promise.
  assert.doesNotMatch(app, /وصلني في 5 لمسات/, 'owner copy audit 2027-01-01');
  assert.doesNotMatch(app, /التاكسي و«أي كابتن» مختارين جاهزين|تأكيد الدبوس أو بيانات راكب الموتسيكل ممكن يزودوا لمسة/, 'owner copy audit');
  assert.match(app, /step === 1 \? 'كمّل للأجرة' : 'راجع وابعت'/);
  // Captain direct accept is explicitly free; negotiation names its cost.
  assert.match(app, /اقبل مجانًا بـ\$\{egp\(order\.proposedFare\)\}/);
  assert.match(app, /أو فاوض بمحاولة واحدة/);
  assert.match(app, /بعت قبولك المجاني للعميل — ما اتخصمتش نقاط/);
  // Support: textarea precedes optional quick chips and folded details.
  const support = app.slice(app.indexOf('function supportNewThreadHtml()'), app.indexOf('function supportMessageHtml'));
  assert.ok(support.indexOf('id="support-new-body"') < support.indexOf('support-quick-chips'));
  assert.ok(support.indexOf('support-quick-chips') < support.indexOf('support-more'));
  assert.match(support, /اختصار اختياري يملأ الصندوق، ومش بيبعت لوحده/);
  // Admin search is local, memory-only, and cleared with identity/session.
  assert.match(app, /اكتب كلمة، ودوس على النتيجة/);
  assert.match(app, /if \(identityChanged\) clearRoleScopedCache\(\);/); assert.match(app, /function clearRoleScopedCache\(\) \{[\s\S]*?state\.adminActionQuery = '';/);
  assert.match(app, /state\.supportNewDraft = emptySupportNewDraft\(\); state\.adminActionQuery = '';/);
  assert.doesNotMatch(app, /safeStorage(?:Set|Get)\([^)]*adminActionQuery|localStorage\.[a-z]+\([^)]*adminActionQuery/);
  // No personal-data analytics SDKs in the shipped web shell.
  const shell = app + read('public/index.html') + read('public/sw.js');
  assert.doesNotMatch(shell, /google-analytics|googletagmanager|gtag\(|mixpanel|posthog|segment\.io/i);
  assert.doesNotMatch(app, /ride-fast-path|وصلني في 5 لمسات/, 'owner copy audit: fast-path card removed');
  assert.match(css, /\.support-quick-label\{display:block/);
});
