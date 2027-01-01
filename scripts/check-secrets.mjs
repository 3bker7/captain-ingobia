#!/usr/bin/env node
// Local secret scan for CI and `npm run check`.
//
// Deliberately dependency-free (no gitleaks binary to install) and
// deliberately quiet: a hit prints only `file:line rule-name`, never the
// matched value, so CI logs cannot become the leak. It is a tripwire for
// accidentally committed credentials, not a substitute for GitHub secret
// scanning / push protection on the account.
//
// Usage: node scripts/check-secrets.mjs [rootDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

// Generated or vendored trees: hashed web assets, the Capacitor-synced
// copy of public/, build output, dependencies and the shipped APK.
const SKIP_DIRS = new Set(['node_modules', '.git']);
const SKIP_PATHS = new Set([
  'public/download', 'android/app/src/main/assets/public',
  'backups', 'data', 'android/app/build',
]);
const SKIP_FILES = new Set(['package-lock.json']);
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.yml', '.yaml', '.toml', '.xml', '.html', '.css', '.md', '.sh', '.sql', '.txt', '.properties', '.gradle', '.example', '.env', '.pem', '.key', '']);

// The Firebase web apiKey is a public project identifier (restricted by
// HTTP referrer + API allowlist in Google Cloud), not a credential; it
// must ship in the browser bundle. It is allowlisted for the Google-key
// rule only, in exactly these generated/public copies.
const GOOGLE_KEY_ALLOWLIST = new Set([
  'public/firebase-config.js',
  'android/app/src/main/assets/public/firebase-config.js',
  'android/app/google-services.json',
]);

const RULES = [
  ['private-key-block', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----\s*\n[A-Za-z0-9+/=]{40,}/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['stripe-live-key', /\b[rs]k_live_[A-Za-z0-9]{16,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/],
  ['bearer-credential', /\bBearer\s+[A-Za-z0-9._~+/-]{30,}={0,2}\b/],
  ['service-account-key', /"private_key"\s*:\s*"-----BEGIN [A-Z ]*PRIVATE KEY-----\\n[A-Za-z0-9+/=\\n]{40,}/],
  ['assigned-secret', /\b(?:PASSWORD|SECRET|API_KEY|ACCESS_TOKEN)\s*[:=]\s*['"][^'"\s]{12,}['"]/],
  ['cloudflare-token', /\b(?:cfut_|cfat_)[A-Za-z0-9_-]{20,}\b/],
];

const findings = [];

function scanFile(file) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  let text;
  try {
    if (fs.statSync(file).size > 2_000_000) return;
    text = fs.readFileSync(file, 'utf8');
  } catch { return; }
  if (text.includes('\0')) return;
  for (const [rule, pattern] of RULES) {
    if (rule === 'google-api-key' && GOOGLE_KEY_ALLOWLIST.has(rel)) continue;
    const match = pattern.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split('\n').length;
      findings.push(`${rel}:${line} ${rule}`);
    }
  }
}

function walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(rel)) walk(full);
    } else if (entry.isFile() && !SKIP_FILES.has(entry.name) && TEXT_EXT.has(path.extname(entry.name))) {
      scanFile(full);
    }
  }
}

walk(root);

if (findings.length) {
  console.error('Possible committed secrets (values withheld):');
  for (const finding of findings) console.error(`  ${finding}`);
  console.error('Remove the credential, rotate it, and keep it in the provider secret store.');
  process.exit(1);
}
console.log('secret scan: no committed credentials found');
