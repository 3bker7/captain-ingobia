'use strict';
// Admin/support tools must follow their own capability in the UI (the
// server already enforces each one), support chips stay >=44px, the
// power tabs hint at horizontal scrolling, and a manual accounting
// settlement is an Arabic select with a preview + separate confirm.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const slice = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));

test('support tools are hidden per capability, owner still replies', () => {
  const thread = slice('function supportThreadHtml()', 'function supportView()');
  assert.match(thread, /canAssignSupport = staff && hasAnyCapability\(\['support\.assign'\]\)/);
  assert.match(thread, /canManageSupport = staff && hasAnyCapability\(\['support\.manage'\]\)/);
  assert.match(thread, /canReplySupport = !staff \|\| isThreadOwner \|\| hasAnyCapability\(\['support\.reply'\]\)/);
  assert.match(thread, /canAssignSupport \|\| canManageSupport \|\| canEscalateSupport \|\| canDecideAppeal \? `<section class="form-card support-staff-tools">/);
  assert.match(thread, /canAssignSupport \? '<button[^>]*data-action="support-claim"/);
  assert.match(thread, /canAssignSupport \? `<form id="support-transfer-form"/);
  assert.match(thread, /canManageSupport \? `<form id="support-status-form"/);
  assert.match(thread, /canReplySupport \|\| canInternal \? `<section class="form-card support-composer">/);
  assert.match(thread, /staff && canReplySupport && state\.supportCannedReplies\.length/);
  assert.match(thread, /الرد في المحادثة دي مش متاح لحسابك/);
  // Notes-only staff keep an internal-only composer, never a public reply.
  assert.match(thread, /internalOnly = staff && !canReplySupport && canInternal/);
  // Handlers re-check before calling the API (server remains the gate).
  assert.match(app, /action === 'support-claim'\) \{\s+if \(!hasAnyCapability\(\['support\.assign'\]\)\)/);
  assert.match(app, /form\.id === 'support-transfer-form'\) \{\s+if \(!hasAnyCapability\(\['support\.assign'\]\)\)/);
  assert.match(app, /form\.id === 'support-status-form'\) \{\s+if \(!hasAnyCapability\(\['support\.manage'\]\)\)/);
  assert.match(app, /staffReply && !internal && !hasAnyCapability\(\['support\.reply'\]\)/);
});

test('accounting tools are hidden per capability', () => {
  const accounting = slice('function powerAccountingHtml()', 'function powerOrderActionsHtml()');
  assert.match(accounting, /canViewAccounting = hasAnyCapability\(\['accounting\.view'\]\)/);
  assert.match(accounting, /canExportAccounting = hasAnyCapability\(\['accounting\.export'\]\)/);
  assert.match(accounting, /canAdjustAccounting = !isSupportRole\(\) && hasAnyCapability\(\['accounting\.adjust'\]\)/);
  assert.match(accounting, /canViewAccounting \? '<button[^>]*data-action="accounting-legacy-report"/);
  assert.match(accounting, /canExportAccounting \? '<button[^>]*data-action="accounting-csv"/);
  assert.match(accounting, /canAdjustAccounting \? `<section class="form-card"><h2>تسوية مالية يدوية<\/h2>/);
  assert.match(accounting, /canViewAccounting && entries\.length/);
  assert.match(accounting, /عرض الحركات والأرصدة مش متاح لحسابك/);
  assert.match(app, /action === 'accounting-csv'\) \{\s+if \(!hasAnyCapability\(\['accounting\.export'\]\)\)/);
  assert.match(app, /action === 'accounting-legacy-report'\) \{\s+if \(!hasAnyCapability\(\['accounting\.view'\]\)\)/);
  assert.match(app, /form\.id === 'accounting-adjustment-form'\) \{\s+if \(isSupportRole\(\) \|\| !hasAnyCapability\(\['accounting\.adjust'\]\)\)/);
});

test('settlement type is an Arabic select with preview and separate confirm', () => {
  const types = slice('const ACCOUNTING_ADJUSTMENT_TYPES', 'function accountingAdjustmentTypeLabel');
  for (const [value, label] of [
    ['adjustment_credit', 'تسوية إضافة'], ['adjustment_debit', 'تسوية خصم'],
    ['fee_waiver', 'إعفاء رسوم'], ['fee_reduction', 'تخفيض رسوم'],
    ['fee_refund', 'رد رسوم'], ['fee_adjustment', 'تعديل رسوم'],
    ['reversal', 'عكس قيد أصلي'],
  ]) {
    assert.match(types, new RegExp(`\\['${value}', '${label}`), value);
  }
  const accounting = slice('function powerAccountingHtml()', 'function powerOrderActionsHtml()');
  assert.match(accounting, /<select id="accounting-type" name="type" required>/);
  assert.doesNotMatch(accounting, /list="accounting-types"|اختر أو اكتب النوع/);
  const preview = slice('function accountingAdjustmentPreviewHtml', 'function powerAccountingHtml()');
  assert.match(preview, /راجع التسوية قبل التنفيذ/);
  assert.match(preview, /الرصيد قبل التسوية/);
  assert.match(preview, /القيد الأصلي:/);
  assert.match(preview, /data-action="accounting-adjustment-edit"/);
  assert.match(accounting, /تأكيد تسجيل التسوية/);
  assert.match(accounting, /معاينة التسوية قبل التنفيذ/);
  // First submit only previews and returns before any API call; the
  // confirm press must carry the exact previewed signature.
  const handler = slice("if (form.id === 'accounting-adjustment-form')", "if (form.id === 'customer-profile-form')");
  assert.ok(handler.indexOf('state.accountingAdjustmentPreview = { signature, body }')
    < handler.indexOf("await api('/api/admin/power/accounting/adjustments'"));
  assert.match(handler, /accountingAdjustmentPreview\?\.signature !== signature/);
  assert.match(handler, /idempotencyKey: state\.accountingAttempt\.idempotencyKey/);
  // Any edit invalidates the preview and keeps the draft.
  assert.match(app, /closest\?\.\('#accounting-adjustment-form'\)/);
  assert.match(app, /state\.accountingAdjustmentDraft\[event\.target\.name\] = event\.target\.value/);
});

test('support chips stay at least 44px and power tabs hint at scrolling', () => {
  const heights = [...css.matchAll(/\.support-chip[^{]*\{[^}]*min-height:(\d+)px/g)]
    .map((match) => Number(match[1]));
  assert.ok(heights.length >= 2, 'support-chip min-height rules exist');
  assert.ok(heights.every((height) => height >= 44), `chip heights ${heights}`);
  assert.match(app, /class="power-tabs-hint"/);
  assert.match(app, /مرّر يمين وشمال عشان تشوف كل الأقسام/);
  assert.match(css, /\.power-tabs\{[^}]*mask-image:linear-gradient/);
  assert.match(css, /\.power-tabs-hint\{/);
});
