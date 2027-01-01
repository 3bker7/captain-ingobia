// Extended parity guard: constants / interface / schema seeds.
//
// scripts/check-domain-parity.mjs already proves src/domain.js and the
// Worker domain copy agree on exported rules. This guard covers the copies
// that check cannot see:
//   1. Duplicated top-level constants in src/server.js vs
//      worker/src/index.js (capability catalog, role defaults, rate
//      limits, session/limit constants, readiness contract, ...), and
//      non-exported domain constants duplicated in the Worker.
//   2. public/app.js interface copies of canonical values (support
//      capability defaults, capability effects/fallback catalog, document
//      types, vehicle capacity, fare/purchase/promised limits, rating
//      tags, order/support/team statuses, captain-guide fee tiers and
//      negotiation/referral numbers, ...).
//   3. worker/schema.sql (SQLite/D1) vs db/schema.sql (PostgreSQL) logical
//      parity: same tables, same columns per table, same string-enum
//      CHECKs, same index coverage (names may differ), and the fee_tiers
//      seed rows in BOTH schemas equal to DEFAULT_FEE_TIERS.
// Nothing here imports project code: sources are parsed as text and only
// pure literal constant expressions are evaluated in an empty vm sandbox,
// so the guard itself can never execute server/Worker/app logic.
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- helpers
export const canonical = (value) => {
  if (value instanceof Set) return [...value].map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  }
  return value === undefined ? null : value;
};
export const sameValue = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const brief = (value) => {
  const text = JSON.stringify(canonical(value));
  return text && text.length > 220 ? `${text.slice(0, 220)}…` : text;
};

// Scan one JS expression starting at `start`, stopping at the top-level
// semicolon. Strings, template literals (with ${} nesting) and comments
// are honoured so a ';' inside copy or SQL never ends the expression.
export function scanExpression(source, start, maxLength = 32768) {
  let i = start;
  let depth = 0;
  const stack = []; // 'template' frames entered via ${ }
  while (i < source.length && i - start <= maxLength) {
    const ch = source[i];
    const next = source[i + 1] || '';
    if (ch === '/' && next === '/') { const eol = source.indexOf('\n', i); i = eol === -1 ? source.length : eol; continue; }
    if (ch === '/' && next === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
    if (ch === "'" || ch === '"') {
      i += 1;
      while (i < source.length && source[i] !== ch) { if (source[i] === '\\') i += 1; i += 1; }
      i += 1; continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === '`') { i += 1; break; }
        if (source[i] === '$' && source[i + 1] === '{') { stack.push(depth); depth += 1; i += 2; break; }
        i += 1;
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (ch === '}' && stack.length && depth === stack[stack.length - 1]) {
        // Closing a template ${ }: resume scanning the template literal.
        stack.pop(); i += 1;
        while (i < source.length) {
          if (source[i] === '\\') { i += 2; continue; }
          if (source[i] === '`') { i += 1; break; }
          if (source[i] === '$' && source[i + 1] === '{') { stack.push(depth); depth += 1; i += 2; break; }
          i += 1;
        }
        continue;
      }
    } else if (ch === ';' && depth === 0 && !stack.length) {
      return { expr: source.slice(start, i), end: i };
    }
    i += 1;
  }
  return { expr: source.slice(start), end: source.length };
}

const extractCache = new Map();
const schemaCache = new Map();
const cached = (cache, key, build) => {
  if (cache.has(key)) return cache.get(key);
  const value = build();
  if (cache.size >= 16) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
};

const NON_PURE = /\b(process|require|import|globalThis|constructor|__proto__|prototype|eval|Function|await|yield)\b/;
// Extract `const NAME = <pure expression>;` declarations. An expression is
// pure when it evaluates in a sandbox holding only Set/Object and the pure
// constants already extracted from the same file (so derived constants
// such as CAPABILITY_KEYS = CAPABILITY_CATALOG.map(...) still resolve).
// Anything referencing the environment fails evaluation and is reported in
// `failed`, never executed against real globals.
export function extractPureConstants(source, { names = null } = {}) {
  return cached(extractCache, `${names ? names.join(',') : '*'}\n${source}`,
    () => extractPureConstantsUncached(source, names));
}

function extractPureConstantsUncached(source, names) {
  const values = new Map();
  const failed = new Set();
  const ambiguous = new Map();
  const sandbox = { Set, Object };
  vm.createContext(sandbox);
  const declaration = /(?:^|\n)[ \t]*(?:export[ \t]+)?const[ \t]+([A-Za-z_$][A-Za-z0-9_$]*)[ \t]*=[ \t]*/g;
  let match;
  while ((match = declaration.exec(source)) !== null) {
    const name = match[1];
    if (names ? !names.includes(name) : !/^[A-Z][A-Z0-9_]{2,}$/.test(name)) continue;
    const { expr } = scanExpression(source, declaration.lastIndex);
    let value;
    try {
      if (NON_PURE.test(expr) || expr.length > 200000) throw new Error('non-pure');
      value = vm.runInContext(`(${expr})`, sandbox, { timeout: 100 });
      if (typeof value === 'function' || value === undefined) throw new Error('non-constant');
      // Only JSON-shaped data (plus Set) counts as a comparable constant.
      JSON.stringify(canonical(value));
    } catch {
      if (!values.has(name)) failed.add(name);
      continue;
    }
    failed.delete(name);
    if (values.has(name) && !sameValue(values.get(name), value)) {
      if (!ambiguous.has(name)) ambiguous.set(name, [values.get(name)]);
      if (!ambiguous.get(name).some((v) => sameValue(v, value))) ambiguous.get(name).push(value);
      continue;
    }
    values.set(name, value);
    sandbox[name] = value;
  }
  return { values, failed, ambiguous };
}

// Constants declared on both sides must be identical. A constant that is
// pure on one side but environment-derived on the other is drift too,
// unless allowlisted with a reason (another guard owns that parity).
export function findConstantDrift(label, a, b, allow = {}) {
  const drifts = [];
  let comparisons = 0;
  const declared = new Set([...a.values.keys(), ...a.failed, ...b.values.keys(), ...b.failed]);
  for (const name of [...declared].sort()) {
    const inA = a.values.has(name) || a.failed.has(name);
    const inB = b.values.has(name) || b.failed.has(name);
    if (!inA || !inB) continue; // one-sided constants are not copies
    if (allow[name]) continue;
    comparisons += 1;
    if (a.ambiguous.has(name) || b.ambiguous.has(name)) {
      drifts.push(`${label}: ${name} is declared with different pure values inside one file`);
      continue;
    }
    if (!a.values.has(name) || !b.values.has(name)) {
      drifts.push(`${label}: ${name} is a pure constant on one side but environment-derived on the other`);
      continue;
    }
    if (!sameValue(a.values.get(name), b.values.get(name))) {
      drifts.push(`${label}: ${name} differs\n    A=${brief(a.values.get(name))}\n    B=${brief(b.values.get(name))}`);
    }
  }
  return { drifts, comparisons };
}

// ------------------------------------------------------------------ schema
const splitTopLevel = (body) => {
  const parts = [];
  let depth = 0; let cur = ''; let quote = false;
  for (const ch of body) {
    if (ch === "'") quote = !quote;
    if (!quote) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      else if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
};

export function parseSchema(sql) {
  return cached(schemaCache, sql, () => parseSchemaUncached(sql));
}

function parseSchemaUncached(sql) {
  const text = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
  const tables = new Map();
  const tableRe = /CREATE TABLE IF NOT EXISTS (\w+)\s*\(/g;
  let match;
  while ((match = tableRe.exec(text)) !== null) {
    let i = tableRe.lastIndex; let depth = 1; let quote = false;
    const start = i;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (ch === "'") quote = !quote;
      else if (!quote) { if (ch === '(') depth += 1; else if (ch === ')') depth -= 1; }
      i += 1;
    }
    const body = text.slice(start, i - 1);
    const columns = [];
    const enums = new Map();
    for (const part of splitTopLevel(body)) {
      const head = part.trim().match(/^"?(\w+)"?/)?.[1];
      if (head && !/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)$/i.test(head)) columns.push(head);
      for (const check of part.matchAll(/CHECK\s*\(\s*(?:(\w+)\s+IS\s+NULL\s+OR\s+)?\(?\s*(\w+)\s+IN\s*\(([^)]*)\)/gi)) {
        const column = check[1] || check[2];
        const values = [...check[3].matchAll(/'([^']*)'/g)].map((v) => v[1]);
        // Numeric IN (0,1) is the SQLite spelling of a PostgreSQL BOOLEAN.
        if (values.length) enums.set(column, values);
      }
    }
    // Numeric bound CHECKs (no string literals), normalized across
    // dialects: NOT <boolean> is the PostgreSQL spelling of <boolean> = 0.
    const numericChecks = new Set();
    for (const check of body.matchAll(/CHECK\s*\(/gi)) {
      let j = check.index + check[0].length; let d = 1; let q = false;
      const from = j;
      while (j < body.length && d > 0) {
        const ch = body[j];
        if (ch === "'") q = !q;
        else if (!q) { if (ch === '(') d += 1; else if (ch === ')') d -= 1; }
        j += 1;
      }
      const raw = body.slice(from, j - 1);
      if (raw.includes("'")) continue;
      const expr = raw.toLowerCase().replace(/\s+/g, ' ').trim()
        .replace(/\b(?<!is )not (\w+)\b/g, '$1 = 0')
        .replace(/\s*(>=|<=|>|<|=)\s*/g, '$1');
      if (!/(>=|<=|>|<|between|=-?\d)/.test(expr)) continue;
      numericChecks.add(expr);
    }
    tables.set(match[1], { columns, enums, numericChecks });
  }
  const indexes = new Map();
  for (const idx of text.matchAll(/CREATE (UNIQUE )?INDEX IF NOT EXISTS (\w+)\s+ON (\w+)\(([^)]*)\)(?:\s+WHERE ([^;]+))?;/gi)) {
    const columns = idx[4].split(',').map((c) => c.trim().replace(/\s+/g, ' ').toLowerCase());
    let where = (idx[5] || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/\s*=\s*/g, '=');
    where = where.replace(/=true\b/g, '=1').replace(/^(\w+)$/, '$1=1'); // PG boolean spelling
    const coverage = `${idx[1] ? 'unique' : 'index'} ${idx[3]}(${columns.join(',')})${where ? ` where ${where}` : ''}`;
    indexes.set(coverage, idx[2]);
  }
  // fee_tiers seed rows (SQLite: INSERT OR IGNORE / active 1;
  // PostgreSQL: ON CONFLICT DO NOTHING / active TRUE).
  const feeSeed = [];
  const seed = text.match(/INSERT(?:\s+OR\s+IGNORE)?\s+INTO\s+fee_tiers\s*\(([^)]*)\)\s*VALUES\s*([\s\S]*?)(?:ON\s+CONFLICT[^;]*)?;/i);
  if (seed) {
    const cols = seed[1].split(',').map((c) => c.trim());
    for (const tuple of splitTopLevel(seed[2].trim().replace(/;$/, ''))) {
      const raw = splitTopLevel(tuple.trim().replace(/^\(|\)$/g, ''));
      const row = {};
      cols.forEach((col, index) => {
        const cell = (raw[index] || '').trim();
        row[col] = /^'.*'$/.test(cell) ? cell.slice(1, -1)
          : /^true$/i.test(cell) ? true : /^false$/i.test(cell) ? false
            : /^null$/i.test(cell) ? null : Number(cell);
      });
      feeSeed.push(row);
    }
  }
  return { tables, indexes, feeSeed };
}

// Known numeric-bound asymmetry, ratcheted: db/schema.sql carries bound
// CHECKs that worker/schema.sql (and the runtime DDL copies inside
// src/server.js / worker/src/index.js) do not. Closing it means editing
// all four DDL copies together, which is a separate migration task; until
// then this list must match exactly — a new asymmetry, or a fixed one
// left listed, fails the guard so the debt can only shrink deliberately.
export const KNOWN_PG_ONLY_NUMERIC_CHECKS = [
  'coupon_redemptions: amount>0',
  'coupons: expires_at is null or starts_at is null or expires_at>starts_at',
  'coupons: max_redemptions is null or max_redemptions>0',
  'coupons: per_user_limit>0',
  'coupons: redemption_count>=0',
  'delivery_confirmation_codes: attempts>=0',
  'delivery_confirmation_codes: max_attempts>0',
  'fee_tiers: fee>=0',
  'fee_tiers: max_fare is null or max_fare>=min_fare',
  'fee_tiers: min_fare>=30',
  'negotiation_usage: free_used between 0 and 3',
  'negotiation_usage: paid_used>=0',
  'offers: fare>=30',
  'orders: fare_credit_applied>=0',
  'orders: final_fare is null or final_fare>=30',
  'orders: passenger_count is null or passenger_count between 1 and 14',
  'orders: proposed_fare>=30',
  'orders: purchase_estimate>=0',
  'point_purchases: points>0',
  'referral_rewards: exempt_orders=15',
  'users: fare_credit_balance>=0',
  'users: fee_exempt_orders>=0',
];

export function findSchemaDrift(pg, worker, knownPgOnlyNumeric = KNOWN_PG_ONLY_NUMERIC_CHECKS) {
  const drifts = [];
  let comparisons = 0;
  const tableNames = new Set([...pg.tables.keys(), ...worker.tables.keys()]);
  for (const table of [...tableNames].sort()) {
    comparisons += 1;
    if (!pg.tables.has(table)) { drifts.push(`schema: table ${table} missing from db/schema.sql`); continue; }
    if (!worker.tables.has(table)) { drifts.push(`schema: table ${table} missing from worker/schema.sql`); continue; }
    const a = pg.tables.get(table); const b = worker.tables.get(table);
    const onlyPg = a.columns.filter((c) => !b.columns.includes(c));
    const onlyWorker = b.columns.filter((c) => !a.columns.includes(c));
    if (onlyPg.length || onlyWorker.length) {
      drifts.push(`schema: ${table} columns differ (db-only: ${onlyPg.join(',') || '-'}; worker-only: ${onlyWorker.join(',') || '-'})`);
    }
    const enumCols = new Set([...a.enums.keys(), ...b.enums.keys()]);
    for (const col of [...enumCols].sort()) {
      comparisons += 1;
      if (!sameValue(a.enums.get(col) || null, b.enums.get(col) || null)) {
        drifts.push(`schema: ${table}.${col} CHECK enum differs (db=${brief(a.enums.get(col))} worker=${brief(b.enums.get(col))})`);
      }
    }
  }
  const pgOnlyNumeric = [];
  for (const table of [...tableNames].sort()) {
    if (!pg.tables.has(table) || !worker.tables.has(table)) continue;
    comparisons += 1;
    for (const expr of pg.tables.get(table).numericChecks) {
      if (!worker.tables.get(table).numericChecks.has(expr)) pgOnlyNumeric.push(`${table}: ${expr}`);
    }
    for (const expr of worker.tables.get(table).numericChecks) {
      if (!pg.tables.get(table).numericChecks.has(expr)) {
        drifts.push(`schema: numeric CHECK ${table}: ${expr} missing from db/schema.sql`);
      }
    }
  }
  comparisons += 1;
  if (!sameValue([...pgOnlyNumeric].sort(), [...knownPgOnlyNumeric].sort())) {
    drifts.push('schema: pg-only numeric CHECK set changed; fix worker/schema.sql + runtime DDL together or update KNOWN_PG_ONLY_NUMERIC_CHECKS deliberately'
      + `\n    actual=${brief([...pgOnlyNumeric].sort())}\n    known=${brief([...knownPgOnlyNumeric].sort())}`);
  }
  for (const [coverage, name] of worker.indexes) {
    comparisons += 1;
    if (!pg.indexes.has(coverage)) drifts.push(`schema: index coverage ${coverage} (${name}) missing from db/schema.sql`);
  }
  for (const [coverage, name] of pg.indexes) {
    comparisons += 1;
    if (!worker.indexes.has(coverage)) drifts.push(`schema: index coverage ${coverage} (${name}) missing from worker/schema.sql`);
  }
  return { drifts, comparisons };
}

// ------------------------------------------------------------- app copies
const APP_CONSTANT_NAMES = [
  'SUPPORT_DEFAULT_CAPABILITIES', 'FALLBACK_CAPABILITY_CATALOG', 'CAPABILITY_EFFECTS',
  'PRIVILEGED_ROLES', 'ROLE_LABELS', 'statusLabels', 'activeStatuses', 'OFFLINE_STAGE_CHAIN',
  'SUPPORT_STATUS_LABELS', 'TEAM_TASK_CATEGORY_LABELS', 'TEAM_TASK_STATUS_LABELS',
  'CANCELLATION_REASON_CHIPS', 'FEE_EXEMPTION_KIND_LABELS', 'ACCOUNTING_ADJUSTMENT_TYPES',
  'legalDocumentMeta', 'CLIENT_VERSION', 'BUNDLED_ANDROID_VERSION_NAME',
];

export function findAppDrift(appSource, canonicalValues) {
  const drifts = [];
  let comparisons = 0;
  const check = (label, actual, expected) => {
    comparisons += 1;
    if (!sameValue(actual, expected)) {
      drifts.push(`app: ${label} differs\n    app=${brief(actual)}\n    canonical=${brief(expected)}`);
    }
  };
  const subset = (label, actual, allowed, { allowDuplicates = false } = {}) => {
    comparisons += 1;
    const extra = [...new Set(actual)].filter((v) => !allowed.includes(v));
    if (extra.length || (!allowDuplicates && new Set(actual).size !== actual.length)) {
      drifts.push(`app: ${label} has unknown/duplicate values: ${extra.join(',') || '(duplicates)'}`);
    }
  };
  const { values: app, failed } = extractPureConstants(appSource, { names: APP_CONSTANT_NAMES });
  for (const name of APP_CONSTANT_NAMES) {
    if (!app.has(name)) drifts.push(`app: constant ${name} not found as a pure literal (${failed.has(name) ? 'non-pure' : 'missing'})`);
  }
  const c = canonicalValues;
  const capabilityKeys = c.CAPABILITY_CATALOG.map(([key]) => key);

  // Capabilities: support defaults are an exact copy; the fallback catalog
  // is an intentional subset; every catalog key needs an effect sentence.
  check('SUPPORT_DEFAULT_CAPABILITIES', app.get('SUPPORT_DEFAULT_CAPABILITIES'), c.ROLE_CAPABILITY_DEFAULTS.support);
  subset('FALLBACK_CAPABILITY_CATALOG keys', (app.get('FALLBACK_CAPABILITY_CATALOG') || []).map(([k]) => k), capabilityKeys);
  check('CAPABILITY_EFFECTS keys', Object.keys(app.get('CAPABILITY_EFFECTS') || {}).sort(), [...capabilityKeys].sort());
  check('PRIVILEGED_ROLES', app.get('PRIVILEGED_ROLES'), c.PRIVILEGED_ROLES);
  check('ROLE_LABELS keys', Object.keys(app.get('ROLE_LABELS') || {}), c.SWITCHABLE_ROLES);
  check('CLIENT_VERSION', app.get('CLIENT_VERSION'), c.PACKAGE_VERSION);
  check('BUNDLED_ANDROID_VERSION_NAME', app.get('BUNDLED_ANDROID_VERSION_NAME'), c.PACKAGE_VERSION);

  // Order/support/team status vocabularies shown to users.
  check('statusLabels keys', Object.keys(app.get('statusLabels') || {}), c.ORDER_STATUSES);
  check('activeStatuses', app.get('activeStatuses'), c.ORDER_STATUSES.filter((s) => !['completed', 'cancelled'].includes(s)));
  const chain = app.get('OFFLINE_STAGE_CHAIN') || [];
  subset('OFFLINE_STAGE_CHAIN', chain, c.ORDER_STATUSES);
  check('OFFLINE_STAGE_CHAIN order', chain, c.ORDER_STATUSES.filter((s) => chain.includes(s)));
  check('SUPPORT_STATUS_LABELS keys', Object.keys(app.get('SUPPORT_STATUS_LABELS') || {}), c.SUPPORT_STATUSES);
  check('TEAM_TASK_CATEGORY_LABELS keys', Object.keys(app.get('TEAM_TASK_CATEGORY_LABELS') || {}), c.TEAM_TASK_CATEGORIES);
  check('TEAM_TASK_STATUS_LABELS keys', Object.keys(app.get('TEAM_TASK_STATUS_LABELS') || {}), c.TEAM_TASK_STATUS_ENUM);
  const chipValues = Object.values(app.get('CANCELLATION_REASON_CHIPS') || {}).flat().map(([v]) => v);
  subset('CANCELLATION_REASON_CHIPS values', chipValues, c.CANCELLATION_CATEGORIES, { allowDuplicates: true }); // customer/captain lists overlap by design
  check('FEE_EXEMPTION_KIND_LABELS keys', Object.keys(app.get('FEE_EXEMPTION_KIND_LABELS') || {}), c.FEE_EXEMPTION_KINDS);
  // Adjustment menu = manual credit/debit, the fee-relief ledger types
  // staff may create by hand (fee_exemption_applied is system-written),
  // plus reversal of an original entry.
  check('ACCOUNTING_ADJUSTMENT_TYPES values',
    (app.get('ACCOUNTING_ADJUSTMENT_TYPES') || []).map(([v]) => v),
    ['adjustment_credit', 'adjustment_debit',
      ...c.FEE_RELIEF_LEDGER_TYPES.filter((t) => t !== 'fee_exemption_applied'), 'reversal']);
  check('legalDocumentMeta keys', Object.keys(app.get('legalDocumentMeta') || {}), Object.keys(c.LEGAL_DOCUMENTS));

  // Captain document types: required/optional upload fields + label map.
  const docList = (name) => {
    const m = appSource.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`));
    if (!m) return null;
    try { return vm.runInNewContext(`(${m[1]})`, Object.create(null), { timeout: 100 }).map(([v]) => v); }
    catch { return null; }
  };
  check('captain document required types', docList('CAPTAIN_REQUIRED_DOCUMENTS'), c.CAPTAIN_DOCUMENT_TYPES);
  check('captain document optional types', docList('CAPTAIN_OPTIONAL_DOCUMENTS'), c.CAPTAIN_OPTIONAL_DOCUMENT_TYPES);
  const docLabels = appSource.match(/function captainDocumentTypeLabel\(type\) \{\s*return \(\{([^}]*)\}/);
  check('captainDocumentTypeLabel keys',
    docLabels ? [...docLabels[1].matchAll(/(\w+):/g)].map((m) => m[1]) : null,
    c.CAPTAIN_ALL_DOCUMENT_TYPES);
  const docStatus = appSource.match(/function documentStatusLabel\(status\) \{\s*return \(\{([^}]*)\}/);
  check('documentStatusLabel keys',
    docStatus ? [...docStatus[1].matchAll(/(\w+):/g)].map((m) => m[1]) : null,
    c.CAPTAIN_DOCUMENT_STATUS_ENUM);

  // Vehicle capacity copies (passenger-count max + draft validation).
  const capacities = [...appSource.matchAll(/\(\{\s*taxi:\s*(\d+),\s*private_car:\s*(\d+),\s*microbus:\s*(\d+),\s*motorcycle:\s*(\d+)\s*\}\)/g)]
    .map((m) => ({ taxi: +m[1], private_car: +m[2], microbus: +m[3], motorcycle: +m[4] }));
  if (!capacities.length) drifts.push('app: vehicle capacity object not found');
  capacities.forEach((capacity, i) => check(`vehicle capacity copy ${i + 1}`, capacity, c.RIDE_VEHICLE_CAPACITY));

  // Numeric input limits mirror the domain bounds the server enforces.
  const inputAttrs = (id) => {
    const m = appSource.match(new RegExp(`<input id="${id}"[^>]*>`))
      || appSource.match(new RegExp(`<input id="${id}-\\$\\{[^>]*>`));
    if (!m) return null;
    const attr = (name) => m[0].match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? null;
    return { min: attr('min'), max: attr('max'), maxlength: attr('maxlength') };
  };
  check('proposed-fare input limits', inputAttrs('proposed-fare'),
    { min: String(c.MIN_CAPTAIN_FARE), max: String(c.MAX_FARE_EGP), maxlength: null });
  check('purchase-estimate input max', inputAttrs('purchase-estimate')?.max, String(c.MAX_PURCHASE_EGP));
  check('promised-minutes input limits', inputAttrs('promised-minutes'),
    { min: '1', max: String(c.MAX_PROMISED_MINUTES), maxlength: null });
  check('rating-comment maxlength', inputAttrs('rating-comment')?.maxlength, String(c.RATING_COMMENT_MAX_LENGTH));
  const negotiate = appSource.match(/<input id="negotiate-fare-[^>]*>/);
  check('negotiate-fare fallback min/max',
    negotiate ? [negotiate[0].match(/minCaptainFare \?\? (\d+)/)?.[1], negotiate[0].match(/max="(\d+)"/)?.[1]] : null,
    [String(c.MIN_CAPTAIN_FARE), String(c.MAX_FARE_EGP)]);
  check('fee-tier-min-fare input min', inputAttrs('fee-tier-min-fare')?.min, String(c.MIN_CAPTAIN_FARE));

  // Rating tags offered in the UI are exactly the server allowlist.
  const ratingSelect = appSource.match(/<select id="rating-tag-[^>]*>([\s\S]*?)<\/select>/);
  check('rating tag options',
    ratingSelect ? [...ratingSelect[1].matchAll(/<option>([^<]+)<\/option>/g)].map((m) => m[1]) : null,
    c.RATING_ALLOWED_TAGS);

  // Trust incident / complaint category vocabularies.
  const trustSelect = appSource.match(/id="trust-type-[^"]*"[^>]*>\$\{(\[[^\]]*\])\.map/);
  let trustTypes = null;
  if (trustSelect) { try { trustTypes = vm.runInNewContext(`(${trustSelect[1]})`, Object.create(null), { timeout: 100 }); } catch { /* drift below */ } }
  check('trust incident type options', trustTypes, c.TRUST_INCIDENT_TYPES);
  const complaintSelect = appSource.match(/<select id="complaint-category-[^>]*>([\s\S]*?)<\/select>/);
  check('complaint category options',
    complaintSelect ? [...complaintSelect[1].matchAll(/<option value="([^"]+)">/g)].map((m) => m[1]) : null,
    c.TRUST_INCIDENT_TYPES);

  // Captain-guide / help copy numbers: fee tiers, negotiation allowance,
  // extra point price, referral exemption, offer TTL, complaint SLA,
  // delivery-code validity. Copy may repeat a number; every repeat must
  // still equal the canonical constant.
  // Guide copy states fractional fares half-open («من 30 وأقل من 50»)
  // while stored tiers name whole-pound ranges (30-49): normalize the
  // exclusive bound back to maxFare = bound - 1 before comparing.
  const guideTiers = [...appSource.matchAll(/أجرة من (\d+) (?:إلى (\d+)|جنيهًا وأقل من (\d+)) جنيه[^:]*: (?:إعفاء كامل من رسوم المنصة|رسوم المنصة (\d+) جنيه)/g)]
    .map((m) => ({ minFare: +m[1], maxFare: m[2] ? +m[2] : +m[3] - 1, fee: m[4] ? +m[4] : 0 }));
  check('captain-guide fee tiers', guideTiers, c.DEFAULT_FEE_TIERS);
  const copyNumbers = (label, pattern, expected) => {
    const found = [...appSource.matchAll(pattern)].map((m) => +m[1]);
    comparisons += 1;
    if (!found.length) drifts.push(`app: ${label} copy not found`);
    else if (found.some((n) => n !== expected)) {
      drifts.push(`app: ${label} copy says ${[...new Set(found)].join('/')} but canonical is ${expected}`);
    }
  };
  copyNumbers('free negotiations', /لك (\d+) محاولات تفاوض مجانية/g, c.FREE_NEGOTIATIONS_PER_DAY);
  copyNumbers('extra negotiation price', /النقطة الإضافية بسعر (\d+) جنيه/g, c.EXTRA_NEGOTIATION_PRICE);
  copyNumbers('referral exempt orders', /إعفاء رسوم (\d+) طلب/g, c.REFERRAL_EXEMPT_ORDERS);
  copyNumbers('offer TTL minutes', /صالح (\d+) دقائق/g, c.OFFER_TTL_MINUTES);
  copyNumbers('complaint SLA hours', /خلال (\d+) ساعة من فتح الشكوى/g, c.COMPLAINT_SLA_HOURS);
  copyNumbers('delivery code validity minutes', /كود تأكيد من 4 أرقام صالح لمدة (\d+) دقيقة/g, c.DELIVERY_CODE_TTL_MINUTES);
  return { drifts, comparisons };
}

// ------------------------------------------------------------------- seeds
export function findSeedDrift(pg, worker, defaultFeeTiers) {
  const drifts = [];
  let comparisons = 0;
  const expected = defaultFeeTiers.map((t) => ({
    id: `tier_default_${t.minFare}_${t.maxFare}`, min_fare: t.minFare, max_fare: t.maxFare, fee: t.fee, active: true,
  }));
  for (const [label, schema] of [['db/schema.sql', pg], ['worker/schema.sql', worker]]) {
    comparisons += 1;
    const actual = schema.feeSeed.map((row) => ({
      id: row.id, min_fare: row.min_fare, max_fare: row.max_fare, fee: row.fee,
      active: row.active === true || row.active === 1,
    }));
    if (!sameValue(actual, expected)) {
      drifts.push(`seed: ${label} fee_tiers seed differs from DEFAULT_FEE_TIERS\n    seed=${brief(actual)}\n    canonical=${brief(expected)}`);
    }
  }
  return { drifts, comparisons };
}

// -------------------------------------------------------------------- main
export function runParityChecks(sources) {
  const drifts = [];
  let comparisons = 0;
  const add = (result) => { drifts.push(...result.drifts); comparisons += result.comparisons; };

  const server = extractPureConstants(sources.serverSource);
  const worker = extractPureConstants(sources.workerSource);
  const domain = extractPureConstants(sources.domainSource);
  add(findConstantDrift('server vs worker constants', server, worker, {
    // Node derives APP_VERSION from package.json/env; check-version.mjs
    // owns version parity across package/Worker/Android/wrangler.
    APP_VERSION: 'owned by scripts/check-version.mjs',
  }));
  add(findConstantDrift('domain vs worker constants', domain, worker));

  const pg = parseSchema(sources.pgSchema);
  const workerSchema = parseSchema(sources.workerSchema);
  add(findSchemaDrift(pg, workerSchema));
  add(findSeedDrift(pg, workerSchema, domain.values.get('DEFAULT_FEE_TIERS') || []));

  // Readiness contract (duplicated in both runtimes, compared above) must
  // name exactly the tables both schemas create.
  const readiness = server.values.get('READINESS_TABLES') || [];
  for (const [label, schema] of [['db/schema.sql', pg], ['worker/schema.sql', workerSchema]]) {
    comparisons += 1;
    if (!sameValue([...schema.tables.keys()].sort(), [...readiness].sort())) {
      drifts.push(`schema: ${label} tables differ from READINESS_TABLES`);
    }
  }
  // Schema enums that mirror domain vocabularies.
  const enumOf = (schema, table, column) => schema.tables.get(table)?.enums.get(column) || null;
  const enumChecks = [
    ['captain_documents.document_type', 'captain_documents', 'document_type', domain.values.get('CAPTAIN_ALL_DOCUMENT_TYPES')],
    ['notifications.category', 'notifications', 'category', domain.values.get('NOTIFICATION_CATEGORIES')],
    ['users.active_role', 'users', 'active_role', server.values.get('SWITCHABLE_ROLES')],
    ['team_task_sessions.category', 'team_task_sessions', 'category', server.values.get('TEAM_TASK_CATEGORIES')],
    ['orders.ride_vehicle_type', 'orders', 'ride_vehicle_type', Object.keys(domain.values.get('RIDE_VEHICLE_CAPACITY') || {})],
  ];
  for (const [label, table, column, expected] of enumChecks) {
    for (const [file, schema] of [['db/schema.sql', pg], ['worker/schema.sql', workerSchema]]) {
      comparisons += 1;
      if (!sameValue(enumOf(schema, table, column), expected)) {
        drifts.push(`schema: ${file} ${label} enum differs from canonical ${brief(expected)}`);
      }
    }
  }

  // Capability catalog sanity: unique keys, role defaults inside catalog,
  // admin = catalog minus the three developer-only keys, developer = all.
  const catalog = server.values.get('CAPABILITY_CATALOG') || [];
  const keys = catalog.map(([key]) => key);
  const defaults = server.values.get('ROLE_CAPABILITY_DEFAULTS') || {};
  comparisons += 3;
  if (new Set(keys).size !== keys.length) drifts.push('capabilities: duplicate keys in CAPABILITY_CATALOG');
  if (!sameValue(defaults.developer, keys)) drifts.push('capabilities: developer defaults must be the full catalog');
  if (!sameValue(defaults.admin, keys.filter((k) => !['capabilities.manage', 'system.manage', 'settings.manage'].includes(k)))) {
    drifts.push('capabilities: admin defaults must be catalog minus capabilities.manage/system.manage/settings.manage');
  }
  for (const [role, list] of Object.entries(defaults)) {
    comparisons += 1;
    const extra = (list || []).filter((k) => !keys.includes(k));
    if (extra.length) drifts.push(`capabilities: ${role} defaults contain unknown keys ${extra.join(',')}`);
  }

  add(findAppDrift(sources.appSource, {
    PACKAGE_VERSION: sources.packageVersion,
    CAPABILITY_CATALOG: catalog,
    ROLE_CAPABILITY_DEFAULTS: defaults,
    PRIVILEGED_ROLES: server.values.get('PRIVILEGED_ROLES'),
    SWITCHABLE_ROLES: server.values.get('SWITCHABLE_ROLES'),
    SUPPORT_STATUSES: server.values.get('SUPPORT_STATUSES'),
    TEAM_TASK_CATEGORIES: server.values.get('TEAM_TASK_CATEGORIES'),
    TEAM_TASK_STATUS_ENUM: enumOf(workerSchema, 'team_task_sessions', 'status'),
    CANCELLATION_CATEGORIES: server.values.get('CANCELLATION_CATEGORIES'),
    // Staff fee-exemption kinds are validated inline in both runtimes
    // (['orders','time','percent','fixed']); the app labels must match.
    FEE_EXEMPTION_KINDS: ['orders', 'time', 'percent', 'fixed'],
    FEE_RELIEF_LEDGER_TYPES: server.values.get('FEE_RELIEF_LEDGER_TYPES'),
    CAPTAIN_DOCUMENT_STATUS_ENUM: enumOf(workerSchema, 'captain_documents', 'status'),
    DELIVERY_CODE_TTL_MINUTES: (server.values.get('DELIVERY_CODE_TTL_MS') || 0) / 60000,
    ...Object.fromEntries([...domain.values].filter(([name]) => [
      'MIN_CAPTAIN_FARE', 'MAX_FARE_EGP', 'MAX_PURCHASE_EGP', 'MAX_PROMISED_MINUTES',
      'FREE_NEGOTIATIONS_PER_DAY', 'EXTRA_NEGOTIATION_PRICE', 'REFERRAL_EXEMPT_ORDERS',
      'OFFER_TTL_MINUTES', 'COMPLAINT_SLA_HOURS', 'DEFAULT_FEE_TIERS', 'ORDER_STATUSES',
      'RIDE_VEHICLE_CAPACITY', 'CAPTAIN_DOCUMENT_TYPES', 'CAPTAIN_OPTIONAL_DOCUMENT_TYPES',
      'CAPTAIN_ALL_DOCUMENT_TYPES', 'RATING_ALLOWED_TAGS', 'RATING_COMMENT_MAX_LENGTH',
      'TRUST_INCIDENT_TYPES', 'LEGAL_DOCUMENTS',
    ].includes(name))),
  }));
  return { drifts, comparisons };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const { drifts, comparisons } = runParityChecks({
    serverSource: read('src/server.js'),
    workerSource: read('worker/src/index.js'),
    domainSource: read('src/domain.js'),
    appSource: read('public/app.js'),
    pgSchema: read('db/schema.sql'),
    workerSchema: read('worker/schema.sql'),
    packageVersion: JSON.parse(read('package.json')).version,
  });
  if (drifts.length) {
    console.error(`extended parity FAILED (${drifts.length} drift(s)):`);
    for (const drift of drifts) console.error(`- ${drift}`);
    process.exit(1);
  }
  console.log(`extended parity ok (${comparisons} comparisons)`);
}
