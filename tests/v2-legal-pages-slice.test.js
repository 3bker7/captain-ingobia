'use strict';
// v2 legal-pages slice: privacy / customer terms / captain guide were
// links out of v2. The pages now open inside v2 for guests too, but
// the legal text is NOT copied: the build points v2 at the same
// canonical lazy legal chunk the current site loads (one source in
// public/app.js), versions come fresh from the public /api/config,
// and a failed version check never hides the text. Search filters
// whole sections and never hides the version line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('../src/server');
const domain = require('../src/domain');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const copy = require(path.join(root, 'public/v2/copy.js'));
const app = read('public/v2/app.js');
const css = read('public/v2/styles.css');
const index = read('public/v2/index.html');
const parity = read('docs/V2-PARITY-AUDIT-AR.md');
const block = app.slice(app.indexOf('var legalRegion'),
  app.indexOf('/* Captain application'));

test('v2 legal UI: pages open inside v2 from home, auth and consents', () => {
  assert.match(index, /id="legalRegion"/);
  for (const doc of ['privacy', 'customerTerms', 'captainGuide']) {
    assert.ok(index.includes(`data-legal-doc="${doc}"`), doc);
    assert.ok(block.includes(`${doc}: { name:`), doc);
  }
  // Auth and consents read links stay inside v2, href kept as fallback.
  assert.match(app, /data-legal-doc="customerTerms" data-legal-return="auth"/);
  assert.match(app, /data-legal-doc="privacy" ' \+\s*'data-legal-return="auth"/);
  assert.match(app, /'data-legal-doc="' \+ doc \+ '" data-legal-return="consents">' /);
  assert.match(app, /legalEl\.hidden = name !== 'legal'/);
  // Public documents: no sign-in gate in the opener.
  assert.doesNotMatch(block.slice(0, block.indexOf('function loadLegal')),
    /currentUser|openAuth/);
  // Honest loading / failure / empty-search states, plain copy, help.
  assert.match(copy['legal.loading'], /جاري التحميل، يرجى الانتظار/);
  for (const key of ['legal.helpQ', 'legal.helpA', 'legal.errorTitle',
    'legal.errorSub', 'legal.retry', 'legal.searchLabel',
    'legal.searchHint', 'legal.noResults', 'legal.clearSearch',
    'legal.versionUnknown']) {
    assert.ok(copy[key], key);
    assert.ok(block.includes(key), key);
  }
  assert.match(block, /pickState\(\{\s*error: Boolean\(s\.error\) && !s\.html,\s*loading: s\.loading && !s\.html/);
  // A failed version check shows the text and says so; it never hides it.
  assert.match(block, /s\.versionKnown = Boolean\(parts\[1\] && parts\[1\]\[doc\]\)/);
  assert.match(block, /legal\.versionUnknown/);
  // Search normalization is symmetric (the team guard defect): the
  // query and the page go through the same function, so a word that
  // is not there stays not found, and ة/ه spellings still match.
  const normalize = new Function(
    `${block.slice(block.indexOf('function normalizeLegalSearch'),
      block.indexOf('function groupLegalSections'))}; return normalizeLegalSearch;`)();
  assert.equal(normalize('الخصوصية'), normalize('الخصوصيه'));
  assert.notEqual(normalize('على'), normalize('إلى'));
  assert.match(block, /legal-updated/);
  // Touch targets >= 48px and phone-readable article.
  assert.match(css, /#legalRegion \.legal-links a\{[^}]*min-height:48px/);
  assert.match(css, /\.legal-home-links a\{[^}]*min-height:48px/);
  assert.match(css, /#legalRegion \.legal-search input\{min-height:48px/);
  assert.match(parity, /الخصوصية والشروط كصفحات داخل الجديدة \| موجود/);
});

test('legal text has one source: v2 loads the canonical chunk by pointer', () => {
  const pointer = read('public/v2/legal-path.js');
  const match = pointer.match(/'(\/assets\/legal\.[a-f0-9]{12}\.min\.js)'/);
  assert.ok(match, pointer);
  const chunk = read(`public${match[1]}`);
  // The chunk is the current site's legal text; v2 copies none of it.
  assert.match(chunk, /توضح هذه السياسة البيانات/);
  assert.doesNotMatch(app, /توضح هذه السياسة البيانات/);
  assert.doesNotMatch(index, /توضح هذه السياسة البيانات/);
  // The build generates and checks the pointer, so it cannot drift.
  const build = read('scripts/build-web.mjs');
  assert.match(build, /v2LegalPathFile/);
  assert.match(build, /public\/v2\/legal-path\.js is missing or stale/);
  assert.match(read('public/sw.js'), /'\/v2\/legal-path\.js'/);
  // The factory renders all three documents with the server version,
  // and falls back honestly when no config arrived.
  const sandbox = { window: {} };
  vm.runInNewContext(chunk, sandbox);
  const factory = sandbox.window.__ingobiaLegalFactory;
  assert.equal(typeof factory, 'function');
  const versions = {
    privacy: { version: '2099-01-01.9', updatedAt: '2099-01-01' },
    customerTerms: { version: '2099-01-01.9', updatedAt: '2099-01-01' },
    captainGuide: { version: '2099-01-01.9', updatedAt: '2099-01-01' },
  };
  for (const [doc, view] of [['privacy', 'privacyView'],
    ['customerTerms', 'customerTermsView'],
    ['captainGuide', 'captainGuideView']]) {
    const html = factory({ view: doc, config: { legalDocuments: versions } })[view]();
    assert.match(html, /2099-01-01\.9/, doc);
    assert.match(html, /<h1>/, doc);
    const fallback = factory({ view: doc, config: { legalDocuments: null } })[view]();
    assert.match(fallback, new RegExp(
      domain.LEGAL_DOCUMENTS[doc].version.replace(/\./g, '\\.')), doc);
  }
});

test('public config serves current legal versions to guests (Node)', async () => {
  const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(
      `http://127.0.0.1:${server.address().port}/api/config`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.legalDocuments, domain.LEGAL_DOCUMENTS);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
