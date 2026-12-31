import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const forbidden = [
  /(^|\/)local\.properties$/,
  /(^|\/)\.env($|\.(?!example$))/,
  /\.(keystore|jks|pem|key)$/i,
  /(^|\/)google-services\.json$/,
  /(^|\/)backups\//,
  /(^|\/)node_modules\//,
];

const allowedApkPaths = new Set([
  'public/download/captain-ingobia.apk',
  'docs/download/captain-ingobia.apk',
]);

export function forbiddenPublishPaths(manifest) {
  return manifest.map((entry) => entry.path).filter((path) =>
    forbidden.some((pattern) => pattern.test(path))
    // A stray APK (e.g. an old debug build under android/public/) must
    // never be published beside the verified release download.
    || (/\.apk$/i.test(path) && !allowedApkPaths.has(path)));
}

// Hashed-asset hygiene: a manifest must never (re)publish a hashed
// asset that index.html no longer references (that is how old pairs
// accumulated and failed CI stale checks), and a manifest touching
// the web sources/shell must carry the currently referenced assets.
export function staleHashedAssetPaths(manifest, referenced) {
  const keep = new Set(referenced);
  return manifest.map((entry) => entry.path)
    .filter((path) => /^public\/assets\/(?:(?:app|legal|admin-legacy|staff)\..+\.min\.js|styles\..+\.min\.css)$/.test(path) && !keep.has(path));
}
export function missingHashedAssetPaths(manifest, referenced) {
  const paths = new Set(manifest.map((entry) => entry.path));
  const touchesWeb = ['public/app.js', 'public/styles.css', 'public/index.html', 'public/sw.js']
    .some((path) => paths.has(path));
  return touchesWeb ? referenced.filter((path) => !paths.has(path)) : [];
}
export function referencedHashedAssets(root = process.cwd()) {
  // Critical assets are referenced by index.html; lazy legal/admin chunks
  // are referenced by the service worker optional shell. Both must be
  // published together or offline legal/admin pages would 404.
  const index = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const swPath = path.join(root, 'public/sw.js');
  const sw = existsSync(swPath) ? readFileSync(swPath, 'utf8') : '';
  return [...new Set([...(index + sw).matchAll(/\/(assets\/(?:(?:app|legal|admin-legacy|staff)\.[a-f0-9]{12}\.min\.js|styles\.[a-f0-9]{12}\.min\.css))/g)]
    .map((match) => `public/${match[1]}`))];
}

if (process.argv[1]?.endsWith('check-publish-manifest.mjs')) {
  const manifest = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const bad = forbiddenPublishPaths(manifest);
  if (bad.length) {
    console.error(`Forbidden publish paths: ${bad.join(', ')}`);
    process.exit(1);
  }
  if (existsSync('public/index.html')) {
    const referenced = referencedHashedAssets();
    const stale = staleHashedAssetPaths(manifest, referenced);
    if (stale.length) {
      console.error(`Stale hashed assets in manifest (not referenced by index.html; delete the old pair instead of republishing): ${stale.join(', ')}`);
      process.exit(1);
    }
    const missing = missingHashedAssetPaths(manifest, referenced);
    if (missing.length) {
      console.error(`Manifest touches web sources/shell but misses referenced hashed assets: ${missing.join(', ')}; run npm run build:web and include them`);
      process.exit(1);
    }
  }
}
