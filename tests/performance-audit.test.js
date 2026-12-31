'use strict';

/*
 * Performance audit guards (2026-12-31): staff workspace is a real lazy
 * chunk with complete explicit dependencies, optional PWA bytes respect
 * save-data/2G, periodic update checks stay foreground-only, invoice
 * rasters load on demand instead of riding every list/poll, and long
 * lists skip off-screen paint. Phone proof remains احمد's device.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function topLevelDeclarations(source) {
  const names = new Set();
  for (const match of source.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) names.add(match[1]);
  for (const match of source.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) names.add(match[1]);
  for (const match of source.matchAll(/^const\s*\{([^}]+)\}\s*=/gm)) {
    for (const part of match[1].split(',')) {
      const name = part.split(':').pop().split('=')[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
    }
  }
  return names;
}

test('staff workspace lazy chunk: complete deps, no precache, factory exports', () => {
  const app = read('public/app.js');
  const build = read('scripts/build-web.mjs');
  const sw = read('public/sw.js');
  const index = read('public/index.html');

  const start = app.indexOf('// __LAZY_STAFF_START__');
  const end = app.indexOf('// __LAZY_STAFF_END__');
  assert.ok(start > 0 && end > start, 'exactly the marked staff section is split');
  assert.equal(app.split('// __LAZY_STAFF_START__').length - 1, 1);
  assert.equal(app.split('// __LAZY_STAFF_END__').length - 1, 1);
  const section = app.slice(start, end);
  const core = app.slice(0, start) + app.slice(end);

  const depsBlock = build.match(/const STAFF_DEPS = \[([\s\S]*?)\];/)[1];
  const deps = new Set([...depsBlock.matchAll(/'([A-Za-z_$][\w$]*)'/g)].map((m) => m[1]));
  const coreDecls = topLevelDeclarations(core);
  const sectionDecls = topLevelDeclarations(section);
  const sectionWords = new Set(section.match(/\b[A-Za-z_$][\w$]*\b/g) || []);
  const missing = [...sectionWords]
    .filter((name) => coreDecls.has(name) && !sectionDecls.has(name) && !deps.has(name))
    .sort();
  assert.deepEqual(missing, [], 'every core name the staff section uses is an explicit dep');

  const staffRef = sw.match(/'(\/assets\/staff\.[a-f0-9]{12}\.min\.js)'/)[1];
  const coreShell = sw.match(/const CORE_SHELL = \[([^\]]*)\];/)[1];
  const optionalShell = sw.match(/const OPTIONAL_SHELL = \[([^\]]*)\];/)[1];
  assert.ok(!coreShell.includes(staffRef), 'staff chunk is not critical shell');
  assert.ok(!optionalShell.includes(staffRef), 'staff chunk is not background-downloaded for customers');
  assert.ok(!index.includes(staffRef), 'staff chunk is not preloaded');

  const context = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(read(`public${staffRef}`), context, { filename: staffRef });
  const workspace = context.window.__ingobiaStaffFactory({});
  for (const name of ['adminView', 'loadPowerOverview', 'openAdminSection',
    'executeCaptainFeeGrant', 'saveCapabilityPending', 'downloadAccountingCsv']) {
    assert.equal(typeof workspace[name], 'function', `staff factory exports ${name}`);
  }
});

test('first click renders before network; optional bytes respect data/battery', () => {
  const app = read('public/app.js');
  const sw = read('public/sw.js');
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('async function loadMe'));
  assert.ok(boot.indexOf('render(false);') < boot.indexOf("api('/api/config')"),
    'guest/returning screen paints before config/me requests');
  assert.match(boot, /whenIdle\(registerServiceWorker, 3000\)/,
    'service-worker precache does not compete with first paint');
  assert.match(sw, /connection\?\.saveData/);
  assert.match(sw, /\['slow-2g', '2g'\]\.includes\(connection\?\.effectiveType\)/,
    'optional shell background fill is skipped on save-data/2G');
  assert.match(app, /state\.online === false \|\| document\.hidden\) return false;/,
    'periodic PWA update check is foreground-only');
  assert.doesNotMatch(app, /watchPosition/, 'GPS stays one-shot, never background tracking');
});

test('invoice rasters are on-demand; images lazy; long lists skip off-screen paint', () => {
  const app = read('public/app.js');
  const css = read('public/styles.css');
  for (const file of ['src/server.js', 'worker/src/index.js']) {
    const source = read(file);
    assert.match(source, /hasInvoice: Boolean\(isPurchase && privilegedViewer && invoiceStage && order\.invoice_data\)/, file);
    assert.match(source, /includeInvoiceData: false/, `${file}: list views omit invoice raster`);
    assert.match(source, /includeInvoiceData && isPurchase && privilegedViewer && invoiceStage \? order\.invoice_data : null/, file);
  }
  assert.match(app, /data-action="load-invoice"/, 'invoice loads only when pressed');
  assert.match(app, /alt="صورة الفاتورة" loading="lazy" decoding="async"/);
  assert.match(app, /row\.hasInvoice && old\?\.invoiceData/,
    'an opened invoice survives list polls without re-downloading');
  assert.match(css, /\.order-card\{[^}]*content-visibility:auto/);
  assert.match(css, /\.support-thread-row\{content-visibility:auto/);
  assert.match(css, /\.power-user-row\{content-visibility:auto/);
});
