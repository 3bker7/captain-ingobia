'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

function extract(start, end) {
  const from = app.indexOf(start);
  const to = app.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `extract ${start}`);
  return app.slice(from, to);
}

test('forms: Arabic-Indic digits normalize and errors say what to do', () => {
  const code = extract('const normalizeFormDigits', 'function clearFieldError');
  const sandbox = {};
  vm.runInNewContext(`${code};globalThis.__forms={normalizeFormDigits,fieldValidationMessage};`, sandbox);
  const { normalizeFormDigits, fieldValidationMessage } = sandbox.__forms;
  assert.equal(normalizeFormDigits('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  assert.equal(normalizeFormDigits('۰۱۲۳'), '0123');
  assert.equal(normalizeFormDigits('010 123'), '010 123');

  const labelled = (label, extra = {}) => ({
    labels: [{
      cloneNode: () => ({
        querySelectorAll: () => [],
        textContent: label,
      }),
    }],
    getAttribute: () => '',
    placeholder: '',
    validity: {},
    ...extra,
  });
  assert.equal(
    fieldValidationMessage(labelled('رقم الهاتف', { validity: { valueMissing: true } })),
    'اكتب رقم الهاتف عشان نكمل.',
  );
  assert.equal(
    fieldValidationMessage(labelled('النوع', { tagName: 'SELECT', validity: { valueMissing: true } })),
    'اختر النوع عشان نكمل.',
  );
  assert.equal(
    fieldValidationMessage(labelled('أجرة الكابتن', {
      type: 'number', min: '30', validity: { rangeUnderflow: true },
    })),
    'أجرة الكابتن ما تقلش عن 30.',
  );
  assert.equal(
    fieldValidationMessage(labelled('كود التأكيد', {
      name: 'code', validity: { patternMismatch: true },
    })),
    'اكتب الكود 4 أرقام.',
  );
  assert.equal(
    fieldValidationMessage(labelled('المبلغ', {
      type: 'number', validity: { badInput: true },
    })),
    'اكتب المبلغ بالأرقام من غير حروف.',
  );
});

test('forms: visible labels stay above fields, placeholder is only an example', () => {
  // Compact admin forms used sr-only / aria-label-only labels; the person
  // using the phone could not see what each control was for.
  for (const prefix of [
    'complaint-status', 'complaint-outcome', 'complaint-note',
    'document-review-status', 'document-review-note', 'document-review-expires',
    'trust-decision', 'trust-type', 'trust-severity', 'trust-restriction', 'trust-note',
  ]) {
    assert.match(app, new RegExp(`<label for="${prefix}-`), prefix);
    assert.doesNotMatch(app, new RegExp(`<label class="sr-only" for="${prefix}-`), prefix);
  }
  assert.match(app, /<label for="power-capability-subject-search">ابحث عن حساب<\/label>/);
  assert.doesNotMatch(app, /aria-label="(?:قرار مراجعة المستند|ملاحظة مراجعة المستند|قرار الواقعة|ملخص المراجعة)"/);
});

test('forms: error under its field keeps hints, summary otherwise, validate on leave', () => {
  // Clearing an error must not delete the field's permanent hint id.
  assert.match(app, /filter\(\(id\) => id && id !== errorId\)/);
  assert.match(app, /\[\.\.\.describedBy, note\.id\]\.join\(' '\)/);
  assert.match(app, /note\.setAttribute\('role', 'alert'\)/);
  assert.match(app, /function showFormError\(form, error\)/);
  assert.match(app, /form-error-summary/);
  assert.match(app, /اللي كتبته لسه موجود ومش هيتمسح/);
  assert.match(css, /\.form-error-summary\{/);
  // Server errors that name a field land under that field.
  assert.match(app, /code\.startsWith\('delivery_code_'\)/);
  assert.match(app, /رقم الهاتف\|رقم التليفون/);
  // Manual validation is field-anchored, not toast-only.
  assert.match(app, /function fieldErrorToast\(id, message\)/);
  assert.doesNotMatch(app, /toast\([^)]*\); document\.getElementById\('[^']+'\)\?\.focus\(\)/);
  // Validation after leaving a filled field, not per keystroke.
  assert.match(app, /addEventListener\('focusout'/);
  assert.match(app, /filled \|\| field\.classList\.contains\('field-invalid'\)/);
  // Real document limit is 2MB; Instinct's invented 5MB is rejected.
  assert.match(app, /صورة المستند أكبر من 2 ميجا\. اختار صورة أصغر\./);
  assert.doesNotMatch(app, /5 ميجا/);
});

test('forms: every submit is single-flight and errors never clear typed values', () => {
  const submit = app.slice(app.indexOf("document.addEventListener('submit'"));
  assert.match(submit, /if \(form\.dataset\.submitting === '1'\) return;/);
  assert.match(submit, /form\.setAttribute\('aria-busy', 'true'\)/);
  assert.match(submit, /submitButtons\.forEach\(\(button\) => \{ button\.disabled = true; \}\)/);
  // Saved-address used to bypass the shared guard with its own handler.
  assert.ok(
    submit.indexOf("form.dataset.submitting = '1'")
      < submit.indexOf("form.id === 'saved-address-form'"),
    'guard runs before saved-address branch',
  );
  assert.match(submit, /captureUnsavedForm\(form\);\s+showFormError\(form, error\);/);
  assert.match(submit, /if \(form\.isConnected\) captureUnsavedForm\(form\);\s+else forgetUnsavedForm\(form\);/);
  // Existing idempotency attempts remain the server-side duplicate guard.
  assert.match(app, /state\.orderCreateAttempt/);
  assert.match(app, /state\.negotiateOfferAttempt/);
  assert.match(app, /state\.pointPurchaseAttempt/);
});

test('forms: unsaved draft survives repaint in memory only, scoped and sensitive-safe', () => {
  assert.match(app, /const unsavedFormValues = new Map\(\);/);
  assert.match(app, /restoreUnsavedFormValues\(\);/);
  // Scoped to account + role + view + form + field.
  assert.match(app, /state\.user\?\.id \|\| 'guest', state\.user\?\.role \|\| 'guest', state\.view/);
  // State-backed drafts keep their own account-tied expiring storage.
  for (const id of ['order-form', 'support-new-form', 'support-message-form', 'accounting-adjustment-form']) {
    assert.match(app, new RegExp(`'${id}'`), id);
  }
  assert.match(app, /ingobia_order_draft/);
  assert.match(app, /ingobia_support_new_draft/);
  // Never remember files, passwords, delete confirmation or document ids,
  // and never persist the generic draft to localStorage.
  assert.match(app, /\['file', 'password', 'hidden', 'submit', 'button', 'reset'\]/);
  assert.match(app, /\['confirmation', 'documentReference'\]/);
  assert.doesNotMatch(app, /safeStorageSet\([^)]*unsavedFormValues/);
  assert.doesNotMatch(app, /localStorage\.setItem\([^)]*unsaved/);
  // Account switch / session end purge it with the other drafts.
  const purge = app.slice(app.indexOf('function purgeLocalDrafts()'), app.indexOf('async function adoptAuthResult'));
  assert.match(purge, /unsavedFormValues\.clear\(\)/);
});
