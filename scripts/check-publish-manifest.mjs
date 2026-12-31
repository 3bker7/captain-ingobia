import { readFileSync } from 'node:fs';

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

if (process.argv[1]?.endsWith('check-publish-manifest.mjs')) {
  const manifest = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const bad = forbiddenPublishPaths(manifest);
  if (bad.length) {
    console.error(`Forbidden publish paths: ${bad.join(', ')}`);
    process.exit(1);
  }
}
