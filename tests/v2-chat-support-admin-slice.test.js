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

test('v2 chat: account and order open one box, not the old site', () => {
  assert.match(html, /id="chatRegion"/);
  assert.match(html, /id="adminRegion"/);
  assert.match(app, /accountChat/);
  assert.match(app, /openChatBtn/);
  assert.match(app, /wantedView === 'chat'/);
  assert.match(app, /wantedView === 'admin'/);
  assert.equal(copy['support.callUs'], 'كلّمنا');
});

test('v2 chat: sending state, failure keeps text, retry cannot duplicate', () => {
  assert.match(app, /chatState\.pending/);
  assert.match(copy['chat.sending'], /بنبعت/);
  assert.match(app, /pending\.failed = true/);
  assert.match(app, /chatState\.draft = pending\.body/);
  assert.match(app, /data-chat-retry/);
  const send = app.slice(app.indexOf('function sendChatMessage'),
    app.indexOf('var adminState'));
  assert.ok(send.indexOf('landed') < send.indexOf('pending.failed = true'),
    'reload-and-check runs before marking a retryable failure');
  assert.match(app, /\/api\/support\/threads/);
  assert.match(app, /\/messages/);
});

test('v2 chat: no instant promise, no secrets, internal note separate', () => {
  assert.equal(copy['chat.noInstantPromise'], 'وصلت رسالتك. أي جديد هيظهر هنا.');
  assert.match(copy['chat.noSecrets'], /كلمة سر/);
  assert.match(copy['chat.noSecrets'], /رقم بطاقة/);
  assert.match(app, /secretLike/);
  assert.match(copy['chat.internalNote'], /مش هتوصل للعميل/);
  assert.match(app, /internal: pending\.internal/);
  assert.match(css, /\.chat-bubble\.internal/);
  assert.match(css, /dashed var\(--muted\)/); // internal note edge, not gold (2027-01-02 colour system)
});

test('v2 support: search, small status chips, tools drawer, assign/escalate', () => {
  assert.match(app, /chatSearchMatch/);
  for (const key of ['chat.filterAll', 'chat.filterWaitingUs',
    'chat.filterWaitingThem', 'chat.filterDone']) assert.ok(copy[key], key);
  assert.match(app, /chat-tools/);
  assert.match(css, /\.chat-tools summary/);
  assert.match(app, /\/claim/);
  assert.match(app, /\/transfer/);
  assert.match(app, /\/escalate/);
  assert.match(app, /hasCap\('support\.notes'\)/);
  assert.match(app, /hasCap\('support\.assign'\)/);
});

test('v2 support fee discount: preview, 50% hint, manager note required', () => {
  assert.match(copy['chat.feePercentHint'], /50/);
  assert.match(copy['chat.managerNote'], /لازمة للدعم/);
  assert.match(app, /fee-adjustment\/preview/);
  assert.match(app, /expectedCurrentFee/);
  assert.match(app, /idempotencyKey = state\.feeKey/);
  const apply = app.slice(app.indexOf('function feeApply'),
    app.indexOf('function sendChatMessage'));
  assert.ok(apply.indexOf('needManagerNote') < apply.indexOf('/fee-adjustment'),
    'manager-note guard runs before the server call');
});

test('v2 admin: action search understands activation and fees', () => {
  assert.match(copy['admin.actHiringWords'], /تفعيل/);
  assert.match(copy['admin.actFees'], /طلبات من غير رسوم/);
  assert.match(app, /adminActionMatch/);
  assert.match(app, /data-admin-action/);
  assert.match(app, /section=orders/);
  assert.match(app, /openHiring\(\)/);
});

test('v2 admin fees: captain-centred, grant and revoke keep history', () => {
  assert.match(app, /\/api\/admin\/power\/captains\//);
  assert.match(app, /usersRole=/);
  assert.match(app, /\/api\/admin\/power\/fee-exemptions/);
  assert.match(app, /\/revoke/);
  assert.match(copy['admin.historyNote'], /مش بيتمسح/);
  assert.match(copy['admin.freeStatusRevoked'], /بقيت في التاريخ/);
  assert.ok(!/method: 'DELETE'[^}]*fee-exemptions/.test(app),
    'free-order grants are revoked, never hard-deleted');
});

test('v2 admin capabilities: three plain steps, server catalog labels mapped', () => {
  for (const key of ['admin.capsStep1', 'admin.capsStep2', 'admin.capsStep3']) {
    assert.ok(copy[key], key);
  }
  assert.match(app, /section=capabilities/);
  assert.match(app, /\/api\/admin\/power\/capabilities/);
  assert.match(app, /capLabel/);
  for (const key of ['cap.support.notes', 'cap.fees.exempt',
    'cap.capabilities.manage', 'cap.documents.view']) assert.ok(copy[key], key);
  assert.ok(!Object.values(copy).some((v) => v.includes('شات')),
    'no banned chat wording in the dictionary');
});

test('v2 chat/admin: loading priority, dictionary, phone layout', () => {
  assert.match(copy['chat.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(copy['admin.loading'], /جاري التحميل، يرجى الانتظار/);
  assert.match(app, /pickState\(\{\s*error: Boolean\(s\.error\) && !s\.rows/);
  assert.match(css, /\.chat-composer\{[^}]*position:sticky/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.match(css, /min-height:48px/);
  assert.ok(!/[؀-ۿ]/.test(app.replace(/\/\*[\s\S]*?\*\//g, '')),
    'no Arabic literal inside v2 app logic');
});
