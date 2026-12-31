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

export function forbiddenPublishPaths(manifest) {
  return manifest.map((entry) => entry.path).filter((path) => forbidden.some((pattern) => pattern.test(path)));
}

// Hashed-asset hygiene: a manifest must never (re)publish a hashed
// asset that index.html no longer references (that is how old pairs
// accumulated and failed CI stale checks), and a manifest touching
// the web sources/shell must carry the currently referenced pair.
export function staleHashedAssetPaths(manifest, referenced) {
  const keep = new Set(referenced);
  return manifest.map((entry) => entry.path)
    .filter((path) => /^public\/assets\/(?:app\..+\.min\.js|styles\..+\.min\.css)$/.test(path) && !keep.has(path));
}
export function missingHashedAssetPaths(manifest, referenced) {
  const paths = new Set(manifest.map((entry) => entry.path));
  const touchesWeb = ['public/app.js', 'public/styles.css', 'public/index.html', 'public/sw.js']
    .some((path) => paths.has(path));
  return touchesWeb ? referenced.filter((path) => !paths.has(path)) : [];
}
export function referencedHashedAssets(root = process.cwd()) {
  const index = readFileSync(path.join(root, 'public/index.html'), 'utf8');
  return [...new Set([...index.matchAll(/\/(assets\/(?:app\.[a-f0-9]{12}\.min\.js|styles\.[a-f0-9]{12}\.min\.css))/g)]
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
