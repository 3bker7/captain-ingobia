'use strict';
/*
 * Measurement audit (2026-12-31): every rate names its denominator,
 * period and source; cohorts are mature with equal follow-up; small
 * samples are labelled not decision-ready and retention deltas are
 * withheld below 30 per cohort; support events come from the same
 * created-in-period thread cohort; truncation is explicit; no new
 * behavioural tracking is introduced.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const root = path.join(__dirname, '..');
const DAY = 86400000;
let seq = 77000000;
const phone = () => `010${String(seq++).slice(-8)}`;
const iso = (ms) => new Date(ms).toISOString();

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'worker/schema.sql'), 'utf8'));
  const prepare = (sql) => {
    let params = [];
    const statement = {
      bind(...values) { params = values.map((v) => (v === undefined ? null : v)); return statement; },
      async first() { return sqlite.prepare(sql).get(...params) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...params) }; },
      async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
      _runSync() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes || 0) } }; },
    };
    return statement;
  };
  return { sqlite, prepare, async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const r = statements.map((s) => s._runSync()); sqlite.exec('COMMIT'); return r; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
}

async function setup(kind, t) {
  let req; let sqlite; let adminLogin;
  if (kind === 'node') {
    const server = createApp({ dbPath: ':memory:', allowDevAdminBootstrap: true });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise((r) => server.close(r)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await fetch(`${base}${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    sqlite = server.db;
    adminLogin = { identifier: 'admin@ingobia.local', password: 'ChangeMe123!' };
  } else {
    const worker = await import('../worker/src/index.js');
    const db = fakeD1(); sqlite = db.sqlite;
    const env = { DB: db, ADMIN_EMAIL: 'admin@measurement.test', ADMIN_PASSWORD: 'admin-password-123' };
    req = async (pathname, { method = 'GET', token, body } = {}) => {
      const response = await worker.default.fetch(new Request(`https://api.example.test${pathname}`, { method,
        headers: { 'Content-Type': 'application/json', Origin: 'https://ingobia.pages.dev',
          ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined }), env);
      return { status: response.status, data: await response.json().catch(() => ({})) };
    };
    adminLogin = { identifier: 'admin@measurement.test', password: 'admin-password-123' };
  }
  const register = async (name) => {
    const p = phone();
    const r = await req('/api/auth/register', { method: 'POST',
      body: { role: 'customer', name, phone: p, password: 'password123', gender: 'male' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, phone: p };
  };
  const makeSupport = async (name) => {
    const user = await register(name);
    sqlite.prepare("UPDATE users SET multi_role_enabled=1, granted_roles=?, granted_role_expiries=NULL, active_role='support' WHERE id=?")
      .run(JSON.stringify(['support']), user.user.id);
    const login = await req('/api/auth/login', { method: 'POST', body: { identifier: user.phone, password: 'password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    return login.data;
  };
  const admin = (await req('/api/auth/login', { method: 'POST', body: adminLogin })).data;
  assert.ok(admin.token, `${kind} admin login`);
  return { req, sqlite, register, makeSupport, admin };
}

function seed(sqlite, { customerId, supportAId, supportBId, adminId }) {
  const now = Date.now();
  const insertThread = sqlite.prepare(`INSERT INTO support_threads
    (id,user_id,subject,category,status,assigned_to,assigned_at,created_at,updated_at)
    VALUES(?,?,?,'general',?,?,?,?,?)`);
  const insertEvent = sqlite.prepare(`INSERT INTO support_thread_events
    (id,thread_id,actor_id,actor_role,event_type,assignee_id,metadata,created_at)
    VALUES(?,?,?,?,?,?,?,?)`);
  // Period cohort thread: two cycles, both answered in time.
  const start = now - 2 * DAY;
  insertThread.run('measure-period-thread', customerId, 'قياس', 'closed', supportAId,
    iso(start + 600000), iso(start), iso(start + 5 * 3600000));
  const periodEvents = [
    ['created', customerId, 'customer', null, null, 0],
    ['claimed', supportAId, 'support', supportAId, null, 600000],
    ['first_response', supportAId, 'support', null, null, 3600000],
    ['resolved', supportAId, 'support', null, null, 2 * 3600000],
    ['reopened', customerId, 'customer', null, null, 3 * 3600000],
    ['staff_reply', supportAId, 'support', null, null, 4 * 3600000],
    ['closed', supportAId, 'support', null, null, 5 * 3600000],
  ];
  periodEvents.forEach(([type, actor, role, assignee, meta, offset], i) => {
    insertEvent.run(`measure-period-${i}`, 'measure-period-thread', actor, role, type,
      assignee, meta, iso(start + offset));
  });
  // Old thread with recent events: must not enter the period cohort,
  // its reopen/escalation/staff counts, or support B's own scope.
  const oldStart = now - 40 * DAY;
  insertThread.run('measure-old-thread', customerId, 'قديمة', 'resolved', supportBId,
    iso(oldStart + 600000), iso(oldStart), iso(now - DAY));
  insertEvent.run('measure-old-reopened', 'measure-old-thread', customerId, 'customer',
    'reopened', null, JSON.stringify({ escalated: true }), iso(now - 2 * DAY));
  insertEvent.run('measure-old-resolved', 'measure-old-thread', supportBId, 'support',
    'resolved', null, JSON.stringify({ escalated: true }), iso(now - DAY));

  // Mature onboarding cohort for days=30: created 45 days ago.
  const insertUser = sqlite.prepare(`INSERT INTO users
    (id,role,name,phone,password_hash,status,verification_status,gender,referral_code,created_at)
    VALUES(?,?,?,?,?,'active','not_required','male',?,?)`);
  const insertOrder = sqlite.prepare(`INSERT INTO orders
    (id,customer_id,captain_id,type,place_name,pickup_address,dropoff_address,details,
     purchase_estimate,proposed_fare,status,created_at,updated_at)
    VALUES(?,?,NULL,'purchase','محل','أ','ب','حاجة',100,50,'published',?,?)`);
  for (let i = 0; i < 6; i += 1) {
    const id = `measure-mature-customer-${i}`;
    insertUser.run(id, 'customer', `ناضج ${i}`, phone(), 'x', `MM${i}`, iso(now - 45 * DAY));
    if (i < 3) {
      const at = iso(now - 44 * DAY);
      insertOrder.run(`measure-mature-order-${i}`, id, at, at);
    }
  }
  // A first order after the equal 30-day follow-up does not complete
  // the cohort, and just-created accounts are not in the denominator.
  const lateAt = iso(now - 14 * DAY);
  insertOrder.run('measure-late-order', 'measure-mature-customer-3', lateAt, lateAt);
  for (let i = 0; i < 6; i += 1) {
    const id = `measure-recent-customer-${i}`;
    insertUser.run(id, 'customer', `جديد ${i}`, phone(), 'x', `MR${i}`, iso(now - 3600000));
    const at = iso(now - 1800000);
    insertOrder.run(`measure-recent-order-${i}`, id, at, at);
  }

  // Task list truncation is explicit at the 200-row cap.
  const insertTask = sqlite.prepare(`INSERT INTO team_task_sessions
    (id,user_id,title,category,status,started_at,closed_at,accumulated_seconds,created_at,updated_at)
    VALUES(?,?,?,'support','closed',?,?,60,?,?)`);
  for (let i = 0; i < 201; i += 1) {
    const at = iso(now - i * 60000);
    insertTask.run(`measure-task-${i}`, adminId, `مهمة قياس ${i}`, at, at, at, at);
  }
}

async function scenario(kind, t) {
  const { req, sqlite, register, makeSupport, admin } = await setup(kind, t);
  const customer = await register('عميل قياس');
  const supportA = await makeSupport('دعم أ');
  const supportB = await makeSupport('دعم ب');
  seed(sqlite, { customerId: customer.user.id, supportAId: supportA.user.id,
    supportBId: supportB.user.id, adminId: admin.user.id });

  const team = await req('/api/admin/power/team-metrics?days=30', { token: admin.token });
  assert.equal(team.status, 200, JSON.stringify(team.data));
  const m = team.data.metrics;
  assert.equal(m.measurement.definition,
    'support_threads_created_in_rolling_period_with_all_recorded_cycle_events');
  assert.equal(m.measurement.source, 'existing_support_thread_events_and_team_task_sessions');
  assert.equal(m.measurement.decisionMinimumSample, 30);
  assert.deepEqual(m.measurement.truncated, { threads: false, events: false, tasks: false });
  assert.ok(Date.parse(m.measurement.periodStart) < Date.parse(m.measurement.periodEnd));
  assert.equal(m.support.threads, 1, 'old thread excluded from period cohort');
  assert.equal(m.support.reopened, 1, 'old-thread reopen excluded');
  assert.equal(m.support.reopenDenominator, 2);
  assert.equal(m.support.reopenDecisionReady, false);
  assert.equal(m.support.escalated, 0, 'old-thread escalation excluded');
  assert.equal(m.support.sla.denominator, 2);
  assert.equal(m.support.sla.met, 2);
  assert.equal(m.support.sla.decisionReady, false, 'two cycles are not a decision sample');
  assert.ok(m.staff.some((row) => row.userId === supportA.user.id));
  assert.ok(!m.staff.some((row) => row.userId === customer.user.id),
    'customer reopen actor is not staff');
  assert.ok(!m.staff.some((row) => row.userId === supportB.user.id),
    'old-thread staff activity excluded');

  const ownA = await req('/api/admin/power/team-metrics?days=30', { token: supportA.token });
  assert.equal(ownA.data.metrics.scope, 'own');
  assert.deepEqual(ownA.data.metrics.staff.map((row) => row.userId), [supportA.user.id]);
  const ownB = await req('/api/admin/power/team-metrics?days=30', { token: supportB.token });
  assert.equal(ownB.data.metrics.support.threads, 0,
    'recent event on an old thread is not own period work');
  assert.deepEqual(ownB.data.metrics.staff, []);

  const ob = m.onboarding;
  assert.equal(ob.definition, 'mature_account_cohort_equal_follow_up_to_first_recorded_action');
  assert.equal(ob.source, 'existing_account_order_offer_rows');
  assert.equal(ob.followUpDays, 30);
  assert.equal(ob.causalClaim, false);
  assert.deepEqual(ob.customer, { suppressed: false, accounts: 6, completed: 3,
    completionRate: 50, decisionReady: false, medianSeconds: 86400 });

  const tasks = await req('/api/team/tasks', { token: admin.token });
  assert.equal(tasks.status, 200, JSON.stringify(tasks.data));
  assert.equal(tasks.data.tasks.length, 200);
  assert.equal(tasks.data.truncated, true, 'task-list cap is explicit, never silent');
}

test('measurement denominators/cohorts/small samples (Node)', async (t) => {
  await scenario('node', t);
});
test('measurement denominators/cohorts/small samples (Worker)', async (t) => {
  await scenario('worker', t);
});
test('measurement UI names period, denominator and small-sample limit', () => {
  const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  for (const text of ['المحادثات اللي اتفتحت في الفترة وكل أحداث دوراتها المسجلة',
    'دورة محسومة', 'عينة أقل من 30 أو بيانات جزئية، للمتابعة بس مش لقرار',
    'مجموعة ناضجة', 'كل حساب اتتابع', 'الفرق مش معروض لحد ما كل فترة توصل 30 حساب',
    'البيانات وصلت لحد القياس', 'ظاهر أول 50', 'ظاهر أول 30']) {
    assert.ok(app.includes(text), text);
  }
  assert.doesNotMatch(app, /google-analytics|gtag\(|mixpanel|amplitude|posthog|hotjar|fullstory|clarity\(/i,
    'no third-party behavioural analytics SDK');
});
