#!/usr/bin/env node
// Deployment safety helpers for production (Cloudflare Worker + Pages).
//
// Subcommands:
//   assert-main            Fail unless GITHUB_REF is refs/heads/main, so a
//                          manual workflow_dispatch from any other branch can
//                          never reach production.
//   record-previous <file> Read the currently deployed Worker version id and
//                          Pages production deployment id from the Cloudflare
//                          API and write them (ids only, no secrets) to <file>
//                          and to the GitHub step summary when available.
//   rollback <file>        Roll Worker and/or Pages back to the ids recorded
//                          in <file>. ROLLBACK_WORKER=1 / ROLLBACK_PAGES=1
//                          select which side(s) to roll back; with neither
//                          set, both recorded sides are rolled back (manual
//                          rollback workflow).
//
// The API token is read from CLOUDFLARE_API_TOKEN in the environment only and
// is never printed, written to disk, or included in any output.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { evaluateReleaseSamples } from './release-compatibility.mjs';

export const WORKER_NAME = 'captain-ingobia-api';
export const PAGES_PROJECT = 'ingobia';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,127}$/;

export function assertMainRef(ref) {
  if (ref !== 'refs/heads/main') {
    throw new Error(`production deploy is main-only; refusing ref ${JSON.stringify(ref || '')}`);
  }
  return true;
}

export function parseWorkerVersionId(payload) {
  const deployments = payload?.result?.deployments;
  const versionId = Array.isArray(deployments)
    ? deployments[0]?.versions?.find((v) => Number(v?.percentage) > 0)?.version_id
      || deployments[0]?.versions?.[0]?.version_id
    : null;
  if (!versionId || !ID_RE.test(versionId)) {
    throw new Error('could not determine current Worker version id from deployments API');
  }
  return versionId;
}

export function parsePagesDeploymentId(payload) {
  const deployments = payload?.result;
  const current = Array.isArray(deployments)
    ? deployments.find((d) => d?.environment === 'production'
        && (d?.latest_stage?.status === 'success' || d?.latest_stage?.name === 'deploy'))
      || deployments.find((d) => d?.environment === 'production')
    : null;
  if (!current?.id || !ID_RE.test(current.id)) {
    throw new Error('could not determine current Pages production deployment id from API');
  }
  return current.id;
}

export function validatePreviousRecord(record) {
  const out = {};
  for (const [key, value] of [['workerVersionId', record?.workerVersionId],
    ['pagesDeploymentId', record?.pagesDeploymentId]]) {
    if (value !== undefined && value !== null && value !== '') {
      if (typeof value !== 'string' || !ID_RE.test(value)) {
        throw new Error(`invalid ${key} in previous-release record`);
      }
      out[key] = value;
    }
  }
  if (!out.workerVersionId && !out.pagesDeploymentId) {
    throw new Error('previous-release record has no Worker version or Pages deployment id');
  }
  return out;
}

async function cloudflare(path, { method = 'GET', body } = {}) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is missing or empty');
  if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId)) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID is missing or malformed');
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}${path}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const codes = Array.isArray(payload?.errors)
      ? payload.errors.map((e) => e?.code).filter(Boolean).join(',')
      : '';
    throw new Error(`Cloudflare API ${method} ${path} failed (HTTP ${response.status}${codes ? `, codes ${codes}` : ''})`);
  }
  return payload;
}

async function recordPrevious(file) {
  const [worker, pages] = await Promise.all([
    cloudflare(`/workers/scripts/${WORKER_NAME}/deployments`),
    cloudflare(`/pages/projects/${PAGES_PROJECT}/deployments?env=production`),
  ]);
  const record = {
    recordedAt: new Date().toISOString(),
    gitSha: process.env.GITHUB_SHA || null,
    workerVersionId: parseWorkerVersionId(worker),
    pagesDeploymentId: parsePagesDeploymentId(pages),
  };
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  const lines = [
    '## Previous production release (rollback target)',
    '',
    `- Recorded at: ${record.recordedAt}`,
    `- Worker \`${WORKER_NAME}\` version: \`${record.workerVersionId}\``,
    `- Pages \`${PAGES_PROJECT}\` deployment: \`${record.pagesDeploymentId}\``,
    '',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines);
  console.log(lines);
  return record;
}

async function rollback(file) {
  const record = validatePreviousRecord(JSON.parse(fs.readFileSync(file, 'utf8')));
  const selective = process.env.ROLLBACK_WORKER !== undefined
    || process.env.ROLLBACK_PAGES !== undefined;
  const doWorker = selective ? process.env.ROLLBACK_WORKER === '1' : Boolean(record.workerVersionId);
  const doPages = selective ? process.env.ROLLBACK_PAGES === '1' : Boolean(record.pagesDeploymentId);
  if (doWorker && !record.workerVersionId) throw new Error('Worker rollback requested but no previous version id recorded');
  if (doPages && !record.pagesDeploymentId) throw new Error('Pages rollback requested but no previous deployment id recorded');
  if (!doWorker && !doPages) throw new Error('nothing selected to roll back');

  // Pages first: stop serving the new UI, then restore the API it talks to.
  if (doPages) {
    await cloudflare(
      `/pages/projects/${PAGES_PROJECT}/deployments/${record.pagesDeploymentId}/rollback`,
      { method: 'POST' },
    );
    console.log(`Pages rolled back to deployment ${record.pagesDeploymentId}`);
  }
  if (doWorker) {
    await cloudflare(`/workers/scripts/${WORKER_NAME}/deployments`, {
      method: 'POST',
      body: {
        strategy: 'percentage',
        versions: [{ version_id: record.workerVersionId, percentage: 100 }],
      },
    });
    console.log(`Worker rolled back to version ${record.workerVersionId}`);
  }
}

// Post-deploy monitoring window: success is declared only after several
// consecutive samples prove the expected version, an ok schema, and a live
// Pages shell. Any bad sample fails the step, and the workflow's existing
// failure handler rolls Worker/Pages back to the recorded previous release.
// This is a gate, not a canary: traffic is already 100% on the new Worker,
// so it bounds detection time instead of blast radius (documented NO-GO).
export async function monitorRelease({
  configUrl,
  readinessUrl,
  pagesUrl,
  expectedVersion = null,
  samples = 6,
  intervalMs = 10000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const collected = [];
  // Warmup: propagation delay is not a failed release. Poll until the first
  // healthy sample (bounded), then require the full consecutive window.
  let warmupLeft = Math.max(samples, 6);
  for (let i = 0; collected.length < samples; i += 1) {
    if (i > 0 && intervalMs > 0) await sleep(intervalMs);
    const sample = { configVersion: null, readinessStatus: 0, schema: null, pagesStatus: 0 };
    try {
      const config = await fetchImpl(configUrl);
      const body = await config.json().catch(() => null);
      sample.configVersion = body?.version || null;
    } catch { /* recorded as a failed sample below */ }
    try {
      const readiness = await fetchImpl(readinessUrl);
      sample.readinessStatus = readiness.status;
      const body = await readiness.json().catch(() => null);
      sample.schema = body?.schema || null;
    } catch { /* recorded as a failed sample below */ }
    try {
      const pages = await fetchImpl(pagesUrl);
      sample.pagesStatus = pages.status;
    } catch { /* recorded as a failed sample below */ }
    const healthy = evaluateReleaseSamples([sample], { expectedVersion }).ok;
    if (!collected.length && !healthy) {
      warmupLeft -= 1;
      console.log(
        `monitor warmup: version=${sample.configVersion || 'unknown'} `
        + `readiness=${sample.readinessStatus} schema=${sample.schema || 'unknown'} pages=${sample.pagesStatus}`,
      );
      if (warmupLeft <= 0) { collected.push(sample); break; }
      continue;
    }
    collected.push(sample);
    console.log(
      `monitor sample ${collected.length}/${samples}: version=${sample.configVersion || 'unknown'} `
      + `readiness=${sample.readinessStatus} schema=${sample.schema || 'unknown'} pages=${sample.pagesStatus}`,
    );
  }
  const verdict = evaluateReleaseSamples(collected, { expectedVersion });
  if (!verdict.ok) {
    throw new Error(`release monitoring window failed: ${verdict.failures.join('; ')}`);
  }
  console.log(`release monitoring window OK: ${samples} consecutive healthy samples`);
  return collected;
}

async function main() {
  const [command, file] = process.argv.slice(2);
  if (command === 'assert-main') {
    assertMainRef(process.env.GITHUB_REF);
    console.log('production ref check ok: refs/heads/main');
  } else if (command === 'record-previous' && file) {
    await recordPrevious(file);
  } else if (command === 'rollback' && file) {
    await rollback(file);
  } else if (command === 'monitor') {
    await monitorRelease({
      configUrl: process.env.MONITOR_CONFIG_URL
        || 'https://captain-ingobia-api.a7med3bker.workers.dev/api/config',
      readinessUrl: process.env.MONITOR_READINESS_URL
        || 'https://captain-ingobia-api.a7med3bker.workers.dev/api/readiness',
      pagesUrl: process.env.MONITOR_PAGES_URL || 'https://ingobia.pages.dev/',
      expectedVersion: process.env.EXPECTED_VERSION || null,
      samples: Math.max(1, Number(process.env.MONITOR_SAMPLES || 6)),
      intervalMs: Math.max(0, Number(process.env.MONITOR_INTERVAL_MS || 10000)),
    });
  } else {
    console.error('usage: deployment-safety.mjs assert-main | record-previous <file> | rollback <file> | monitor');
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(String(error?.message || error));
    process.exit(1);
  });
}
