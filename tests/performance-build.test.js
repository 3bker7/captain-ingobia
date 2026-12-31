'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { gzipSync } = require('node:zlib');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const gzip = (text) => gzipSync(text, { level: 9 }).length;

test('production shell serves reproducible hashed minified app/styles only', () => {
  const output = execFileSync(process.execPath, ['scripts/build-web.mjs', '--check'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.match(output, /optimized web assets are current/);
  assert.match(output, /total app\+styles gzip:/);

  const index = read('public/index.html');
  const sw = read('public/sw.js');
  const appRefs = [...index.matchAll(/(?:href|src)="(\/assets\/app\.[a-f0-9]{12}\.min\.js)"/g)].map((m) => m[1]);
  const cssRefs = [...index.matchAll(/href="(\/assets\/styles\.[a-f0-9]{12}\.min\.css)"/g)].map((m) => m[1]);
  assert.equal(appRefs.length, 2, 'app preload + script');
  assert.equal(cssRefs.length, 2, 'styles preload + stylesheet');
  assert.equal(new Set(appRefs).size, 1);
  assert.equal(new Set(cssRefs).size, 1);
  assert.doesNotMatch(index, /(?:href|src)="\/(?:app\.js|styles\.css)"/);
  assert.ok(sw.includes(`'${appRefs[0]}'`), 'SW precaches optimized app');
  assert.ok(sw.includes(`'${cssRefs[0]}'`), 'SW precaches optimized styles');
  const legalRefs = [...sw.matchAll(/'(\/assets\/legal\.[a-f0-9]{12}\.min\.js)'/g)].map((m) => m[1]);
  const adminRefs = [...sw.matchAll(/'(\/assets\/admin-legacy\.[a-f0-9]{12}\.min\.js)'/g)].map((m) => m[1]);
  const staffRefs = [...sw.matchAll(/'(\/assets\/staff\.[a-f0-9]{12}\.min\.js)'/g)].map((m) => m[1]);
  assert.equal(legalRefs.length, 1, 'one lazy legal chunk in SW optional shell');
  assert.equal(adminRefs.length, 1, 'one lazy admin chunk in SW optional shell');
  assert.equal(staffRefs.length, 1, 'one lazy staff chunk referenced by SW runtime cache');
  const coreShell = sw.match(/const CORE_SHELL = \[([^\]]*)\];/)[1];
  const optionalShell = sw.match(/const OPTIONAL_SHELL = \[([^\]]*)\];/)[1];
  assert.ok(!coreShell.includes(staffRefs[0]) && !optionalShell.includes(staffRefs[0]),
    'staff workspace is never precached for customers; it runtime-caches on staff use');
  assert.ok(!index.includes(legalRefs[0]) && !index.includes(adminRefs[0]) && !index.includes(staffRefs[0]),
    'lazy chunks are never preloaded by first paint');
  assert.doesNotMatch(sw, /'\/(?:app\.js|styles\.css)'/);
  assert.match(sw, /const CACHE = 'ingobia-v18-[a-f0-9]{8}';/);

  const appSource = read('public/app.js');
  const cssSource = read('public/styles.css');
  const appMin = read(`public${appRefs[0]}`);
  const cssMin = read(`public${cssRefs[0]}`);
  assert.ok(appSource.length > 100000 && cssSource.length > 30000, 'readable sources remain canonical');
  assert.ok(Buffer.byteLength(appMin) < Buffer.byteLength(appSource) * 0.85, 'app parse size is materially smaller');
  assert.ok(gzip(appMin) < gzip(appSource) * 0.92, 'app gzip is smaller');
  assert.ok(gzip(cssMin) < gzip(cssSource), 'styles gzip is smaller');
  assert.ok(gzip(appMin) + gzip(cssMin) < (gzip(appSource) + gzip(cssSource)) * 0.92, 'combined gzip is materially smaller');
  const legalMin = read(`public${legalRefs[0]}`);
  const adminMin = read(`public${adminRefs[0]}`);
  const staffMin = read(`public${staffRefs[0]}`);
  assert.ok(appMin.includes(legalRefs[0]) && appMin.includes(adminRefs[0]) && appMin.includes(staffRefs[0]),
    'core loader points at the current lazy chunks');
  assert.doesNotMatch(appMin, /توضح هذه السياسة البيانات/, 'legal text is out of the critical core');
  assert.match(legalMin, /توضح هذه السياسة البيانات/, 'legal text ships in the lazy chunk');
  assert.doesNotMatch(appMin, /تقارير وتصدير/, 'legacy admin board is out of the critical core');
  assert.match(adminMin, /تقارير وتصدير/, 'legacy admin board ships in the lazy chunk');
  assert.doesNotMatch(appMin, /عايز تعمل إيه؟/, 'staff power workspace is out of the critical core');
  assert.match(staffMin, /عايز تعمل إيه؟/, 'staff power workspace ships in the lazy chunk');
  new vm.Script(legalMin, { filename: legalRefs[0] });
  new vm.Script(adminMin, { filename: adminRefs[0] });
  new vm.Script(staffMin, { filename: staffRefs[0] });
  assert.doesNotMatch(appMin + legalMin + adminMin + staffMin + cssMin, /sourceMappingURL/);
  assert.equal(fs.readdirSync(path.join(root, 'public/assets')).filter((name) => name.endsWith('.map')).length, 0);
  new vm.Script(appMin, { filename: appRefs[0] });

  const headers = read('public/_headers');
  assert.match(headers, /\/assets\/\*\n  Cache-Control: public, max-age=31536000, immutable/);

  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['build:web'], 'node scripts/build-web.mjs');
  assert.match(pkg.scripts['cap:sync'], /^npm run build:web && cap sync android$/);
  assert.match(pkg.scripts.check, /^npm run check:migrations && .*npm run check:domain && .*npm run check:routes && npm run check:version && npm run check:web &&/);
  assert.equal(pkg.devDependencies.esbuild, '0.28.2', 'optimizer version is pinned for reproducibility');

  const apkScript = read('scripts/build-android-apk.sh');
  assert.ok(apkScript.indexOf('npm run build:web') < apkScript.indexOf('npx cap sync android'),
    'APK sync rebuilds optimized assets first');
});
