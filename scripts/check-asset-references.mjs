#!/usr/bin/env node
/**
 * Pre-publish asset-reference gate (owner defect 2027-01-01, team unit
 * asset-reference-gate-check adapted): every JS/CSS referenced by the
 * HTML shells, the app bundle's lazy-chunk loaders, and the service
 * worker precache must exist in the publishable public/ tree under the
 * exact same name. A mismatch once shipped index+app without the
 * staff/admin chunks, so admin tools failed on the owner's phone
 * while readiness stayed green. Orphans warn only (stale hashed
 * assets accumulate because manifest publishing cannot delete).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');

const normalize = (value) => {
  if (typeof value !== 'string') return null;
  let p = value.trim().split(/[?#]/, 1)[0].replace(/\\/g, '/');
  if (/^(?:https?:)?\/\//i.test(p) || /^(?:data|blob|javascript):/i.test(p)) return null;
  if (!/\.(?:js|css)$/i.test(p)) return null;
  p = p.replace(/^\/+/, '').replace(/^(?:\.\/)+/, '').replace(/^public\//, '');
  return p.split('/').some((part) => part === '..' || part === '.') ? null : p;
};

const referenced = new Set();
const addRefs = (text) => {
  for (const match of String(text).matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)) {
    const p = normalize(match[1]);
    if (p) referenced.add(p);
  }
  for (const match of String(text).matchAll(/\/assets\/[A-Za-z0-9._-]+\.min\.(?:js|css)/g)) {
    const p = normalize(match[0]);
    if (p) referenced.add(p);
  }
};

for (const shell of ['index.html', 'trust/index.html', 'account-deletion/index.html', 'sw.js']) {
  addRefs(fs.readFileSync(path.join(publicDir, shell), 'utf8'));
}
// Lazy chunks are referenced only from inside the app bundle.
const appAsset = [...referenced].find((p) => /^assets\/app\.[a-f0-9]+\.min\.js$/.test(p));
if (!appAsset) {
  console.error('FAIL asset-reference gate: index does not reference a hashed app bundle');
  process.exit(1);
}
addRefs(fs.readFileSync(path.join(publicDir, appAsset), 'utf8'));

const published = new Set();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      const p = normalize(path.relative(publicDir, full));
      if (p) published.add(p);
    }
  }
};
walk(publicDir);

const missing = [...referenced].filter((p) => !published.has(p)).sort();
const orphaned = [...published].filter((p) => !referenced.has(p) && p.startsWith('assets/')).sort();
if (orphaned.length) console.log(`warn orphaned published assets (not referenced): ${orphaned.join(', ')}`);
if (missing.length) {
  console.error(`FAIL asset-reference gate: referenced but not in publishable tree:\n- ${missing.join('\n- ')}`);
  process.exit(1);
}
console.log(`PASS asset-reference gate: ${referenced.size} referenced JS/CSS all present in public/`);
