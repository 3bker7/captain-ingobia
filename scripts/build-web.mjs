#!/usr/bin/env node
/**
 * Reproducible production web build.
 *
 * Readable sources stay in public/app.js and public/styles.css (tests and
 * day-to-day edits use those). The browser/PWA/APK shell loads only the
 * content-hashed minified copies in public/assets/, so Cloudflare Pages can
 * serve them immutable and the service worker precaches exactly one version.
 * No source maps are emitted or published.
 *
 * Usage:
 *   node scripts/build-web.mjs          # write optimized assets + references
 *   node scripts/build-web.mjs --check  # fail if committed assets are stale
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build as esbuild, transform } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const assetsDir = path.join(publicDir, 'assets');
const checkOnly = process.argv.includes('--check');

const hash12 = (content) => createHash('sha256').update(content).digest('hex').slice(0, 12);
const gzipBytes = (content) => gzipSync(content, { level: 9 }).length;

async function optimized() {
  const appSource = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  const cssSource = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
  const [appBundle, css] = await Promise.all([
    // app.js exports no globals and uses no inline handlers; an IIFE lets
    // esbuild safely mangle top-level names too, cutting parse size sharply.
    esbuild({
      stdin: { contents: appSource, loader: 'js', sourcefile: 'app.js' },
      bundle: true,
      write: false,
      format: 'iife',
      minify: true,
      target: 'es2020',
      charset: 'utf8',
      legalComments: 'none',
      sourcemap: false,
    }),
    transform(cssSource, {
      loader: 'css',
      minify: true,
      target: 'es2020',
      charset: 'utf8',
      legalComments: 'none',
      sourcemap: false,
    }),
  ]);
  const app = { code: appBundle.outputFiles[0].text };
  const appName = `app.${hash12(app.code)}.min.js`;
  const cssName = `styles.${hash12(css.code)}.min.css`;
  const combined = hash12(`${appName}:${cssName}`).slice(0, 8);
  return {
    appSource,
    cssSource,
    files: new Map([
      [appName, app.code],
      [cssName, css.code],
    ]),
    appPath: `/assets/${appName}`,
    cssPath: `/assets/${cssName}`,
    cacheName: `ingobia-v18-${combined}`,
  };
}

function expectedIndex(html, build) {
  let cssRefs = 0;
  let appRefs = 0;
  const next = html
    .replace(/href="\/(?:assets\/styles\.[a-f0-9]{12}\.min\.css|styles\.css)"/g, () => {
      cssRefs += 1;
      return `href="${build.cssPath}"`;
    })
    .replace(/(href|src)="\/(?:assets\/app\.[a-f0-9]{12}\.min\.js|app\.js)"/g, (_match, attr) => {
      appRefs += 1;
      return `${attr}="${build.appPath}"`;
    });
  if (cssRefs !== 2 || appRefs !== 2) {
    throw new Error(`index.html must reference optimized CSS/JS twice each (preload + load); found CSS=${cssRefs}, JS=${appRefs}`);
  }
  return next;
}

function expectedServiceWorker(sw, build) {
  let cacheRefs = 0;
  let cssRefs = 0;
  let appRefs = 0;
  const next = sw
    .replace(/const CACHE = '[^']+';/, () => {
      cacheRefs += 1;
      return `const CACHE = '${build.cacheName}';`;
    })
    .replace(/'\/(?:assets\/styles\.[a-f0-9]{12}\.min\.css|styles\.css)'/g, () => {
      cssRefs += 1;
      return `'${build.cssPath}'`;
    })
    .replace(/'\/(?:assets\/app\.[a-f0-9]{12}\.min\.js|app\.js)'/g, () => {
      appRefs += 1;
      return `'${build.appPath}'`;
    });
  if (cacheRefs !== 1 || cssRefs !== 1 || appRefs !== 1) {
    throw new Error(`sw.js must precache optimized CSS/JS once each; found cache=${cacheRefs}, CSS=${cssRefs}, JS=${appRefs}`);
  }
  return next;
}

// Every generated-looking file in public/assets/ is build output: the
// current hashed pair plus any stale hashed pair, source map, or temp
// file left by an earlier build/publish. Build mode deletes all but
// the current pair; --check fails listing them. This matters because
// manifest publishing only adds/updates files, so old hashed assets
// accumulate in the repo and used to fail CI as "stale" forever.
function generatedAssetNames() {
  if (!fs.existsSync(assetsDir)) return [];
  return fs.readdirSync(assetsDir)
    .filter((name) => /^(?:app\..+\.min\.js|styles\..+\.min\.css)(?:\.map)?$/.test(name)
      || name.endsWith('.tmp'))
    .sort();
}

function report(build) {
  const rows = [
    ['app.js', build.appSource, build.files.get(path.basename(build.appPath)), build.appPath],
    ['styles.css', build.cssSource, build.files.get(path.basename(build.cssPath)), build.cssPath],
  ];
  for (const [label, before, after, servedPath] of rows) {
    const beforeRaw = Buffer.byteLength(before);
    const afterRaw = Buffer.byteLength(after);
    const beforeGzip = gzipBytes(before);
    const afterGzip = gzipBytes(after);
    const pct = ((1 - afterGzip / beforeGzip) * 100).toFixed(1);
    console.log(`${label}: ${beforeRaw} -> ${afterRaw} bytes; gzip ${beforeGzip} -> ${afterGzip} bytes (-${pct}%) at ${servedPath}`);
  }
  const beforeGzip = gzipBytes(build.appSource) + gzipBytes(build.cssSource);
  const afterGzip = [...build.files.values()].reduce((sum, code) => sum + gzipBytes(code), 0);
  console.log(`total app+styles gzip: ${beforeGzip} -> ${afterGzip} bytes (-${((1 - afterGzip / beforeGzip) * 100).toFixed(1)}%)`);
}

const build = await optimized();
for (const code of build.files.values()) {
  if (code.includes('sourceMappingURL')) throw new Error('source maps must not be published');
}

const indexPath = path.join(publicDir, 'index.html');
const swPath = path.join(publicDir, 'sw.js');
// Physical shells make direct load/refresh/share of these public routes
// independent of Pages SPA rewrite/canonicalisation behaviour. They are
// exact copies of the generated root shell, so hashed assets cannot drift.
const routeShellPaths = ['trust', 'account-deletion'].map((route) => path.join(publicDir, route, 'index.html'));
const indexExpected = expectedIndex(fs.readFileSync(indexPath, 'utf8'), build);
const swExpected = expectedServiceWorker(fs.readFileSync(swPath, 'utf8'), build);
const expectedNames = [...build.files.keys()].sort();

if (checkOnly) {
  const problems = [];
  if (fs.readFileSync(indexPath, 'utf8') !== indexExpected) problems.push('public/index.html does not reference the current optimized assets; run npm run build:web');
  if (fs.readFileSync(swPath, 'utf8') !== swExpected) problems.push('public/sw.js cache/precache does not match the current optimized assets; run npm run build:web');
  for (const routeShellPath of routeShellPaths) {
    if (!fs.existsSync(routeShellPath) || fs.readFileSync(routeShellPath, 'utf8') !== indexExpected) {
      problems.push(`${path.relative(root, routeShellPath)} is missing or stale; run npm run build:web`);
    }
  }
  const actualNames = generatedAssetNames();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    problems.push(`public/assets generated files are stale (old hashed assets accumulate when publishing only adds files): expected ${expectedNames.join(', ')}, found ${actualNames.join(', ') || 'none'}; run npm run build:web to clean them`);
  }
  for (const [name, code] of build.files) {
    const file = path.join(assetsDir, name);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== code) problems.push(`public/assets/${name} is missing or stale`);
  }
  if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).some((name) => name.endsWith('.map'))) {
    problems.push('public/assets must not contain source maps');
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log('optimized web assets are current');
  report(build);
} else {
  fs.mkdirSync(assetsDir, { recursive: true });
  for (const [name, code] of build.files) {
    const file = path.join(assetsDir, name);
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, code);
    fs.renameSync(temp, file);
  }
  for (const name of generatedAssetNames()) {
    if (!build.files.has(name)) fs.rmSync(path.join(assetsDir, name));
  }
  fs.writeFileSync(indexPath, indexExpected);
  for (const routeShellPath of routeShellPaths) {
    fs.mkdirSync(path.dirname(routeShellPath), { recursive: true });
    fs.writeFileSync(routeShellPath, indexExpected);
  }
  fs.writeFileSync(swPath, swExpected);
  report(build);
}
