// Shared test setup: connection, fixed fictional fixture, rolled-back transactions.
// Access-rule tests for the Lab Portal database (behaviour table B1-B15, R1-R3, leads L1-L3).
// Runs against the real Supabase database, but every test runs inside a transaction that is
// ROLLED BACK, so nothing is ever left behind. If the schema is not there yet, the migration
// files are applied inside the same transaction first (tests-first workflow).
// Run: node --test tests/   (needs SUPABASE_DB_PASSWORD in the environment)
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const REF = 'besicdfanpioxyteqlrg';
const conn = {
  host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
  user: 'postgres.' + REF, password: process.env.SUPABASE_DB_PASSWORD, ssl: require('../scripts/db_ssl.js'),
};
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('SUPABASE_DB_PASSWORD not set: load ~/.lab-portal/secrets.env first'); process.exit(1); }
const MIG = path.join(__dirname, '..', 'supabase', 'migrations');

// Fixed ids so failures are readable. Names are fictional.
const U = {
  admin: '00000000-0000-4000-a000-000000000001', lead: '00000000-0000-4000-a000-000000000002',
  m1: '00000000-0000-4000-a000-000000000003', m2: '00000000-0000-4000-a000-000000000004',
  m3: '00000000-0000-4000-a000-000000000005', pend: '00000000-0000-4000-a000-000000000006',
  gone: '00000000-0000-4000-a000-000000000007', stranger: '00000000-0000-4000-a000-000000000008',
};
const G = { g1: '00000000-0000-4000-b000-000000000001', g2: '00000000-0000-4000-b000-000000000002' };
const T = { t1: '00000000-0000-4000-c000-000000000001', t2: '00000000-0000-4000-c000-000000000002',
  t3: '00000000-0000-4000-c000-000000000003', t4: '00000000-0000-4000-c000-000000000004' };
const P = { p1: '00000000-0000-4000-d000-000000000001', p2: '00000000-0000-4000-d000-000000000002',
  p3: '00000000-0000-4000-d000-000000000003', p4: '00000000-0000-4000-d000-000000000004',
  p5: '00000000-0000-4000-d000-000000000005' };

// Speed (Gap, 2 Dec 2026: "can we run a test that doesn't last 15 minutes"): one connection per test file, and each
// test's set-up (pending migrations + hiding live rows + the fixture) goes to the server in ONE round trip.
let shared = null, pending = null;
async function client() {
  if (shared) return shared;
  shared = new Client(conn); await shared.connect();
  // ISS-039: a hung test transaction ends itself after 30 s idle and never waits more than 10 s for a lock.
  await shared.query("set idle_in_transaction_session_timeout = '30s'; set lock_timeout = '10s'");
  // migrations the live database has not had yet (tests-first: new rules are tried before pushing); same for every test in the run
  const done = new Set((await shared.query('select version from supabase_migrations.schema_migrations')).rows.map(r => r.version));
  pending = fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort().filter(f => !done.has(f.split('_')[0]))
    .map(f => fs.readFileSync(path.join(MIG, f), 'utf8')).join(';\n');
  return shared;
}
require('node:test').after(async () => { if (shared) await shared.end(); });

async function withTx(fn) {
  const c = await client();
  try {
    // live content (e.g. Gap's own test post and channel) must not change test counts: hide it inside this
    // transaction only; the rollback below puts every live row back untouched
    await c.query('begin;\n' + pending + ';\n' +
      'delete from public.announcements; delete from public.channels; delete from public.library_files; delete from public.tasks; delete from public.projects; delete from public.member_profiles;;\n' + FIXTURE);
    await fn(helpers(c));
  } finally { await c.query('rollback'); }
}

let sp = 0;
const claims = (uid) => uid ? `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true);`
  : `set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);`;
function helpers(c) {
  // Run sql as a signed-in user (uid) or as anon (uid = null); errors are rolled back to a savepoint and rethrown.
  // 3 round trips: savepoint + role, the statement, reset + release. uids are the fixed test ids below (never user input).
  async function as(uid, sql, params = []) {
    if (uid && !/^[0-9a-f-]{36}$/.test(uid)) throw new Error('bad test uid');
    const name = 'sp' + (++sp);
    await c.query(`savepoint ${name}; ${claims(uid)}`);
    try {
      const r = await c.query(sql, params);
      await c.query(`reset role; select set_config('request.jwt.claims', '', true); release savepoint ${name}`);
      return r.rows;
    } catch (e) { await c.query(`rollback to savepoint ${name}; reset role`); throw e; }
  }
  const root = async (sql, params = []) => (await c.query(sql, params)).rows;
  const refused = async (p) => { await assert.rejects(p); };
  return { as, root, refused };
}

// The fixture as one SQL text (fictional names; fixed ids so failures are readable).
const L = (v) => `'${v}'`;
const FIXTURE = [
  `insert into auth.users (id, email, aud, role) values ${Object.entries(U).map(([k, id]) => `(${L(id)}, '${k}@test.example', 'authenticated', 'authenticated')`).join(', ')};`,
  `insert into public.members (id, email, name, role, status, personal_email) values ${[[U.admin, 'Admin Person', 'admin', 'active'], [U.lead, 'Lena Lead', 'member', 'active'],
    [U.m1, 'Mo One', 'member', 'active'], [U.m2, 'Mia Two', 'member', 'active'], [U.m3, 'Max Three', 'member', 'active'],
    [U.pend, 'Pat Pending', 'member', 'pending'], [U.gone, 'Gus Gone', 'member', 'removed']].map(([id, name, role, status]) =>
    `(${L(id)}, '${Object.keys(U).find(k => U[k] === id)}@test.example', '${name}', '${role}', '${status}', 'private-${name.split(' ')[0].toLowerCase()}@mail.example')`).join(', ')};`,
  `insert into public.groups (id, name) values (${L(G.g1)}, 'Group One'), (${L(G.g2)}, 'Group Two');`,
  `insert into public.group_members (group_id, member_id, is_lead) values (${L(G.g1)}, ${L(U.lead)}, true), (${L(G.g1)}, ${L(U.m1)}, false), (${L(G.g1)}, ${L(U.m2)}, false),
    (${L(G.g1)}, ${L(U.pend)}, false), (${L(G.g2)}, ${L(U.m3)}, false), (${L(G.g1)}, ${L(U.gone)}, false);`,
  // T1 individual, Group One, open: P1 deadline passed, P2 future. T2 group-shared, Group One, open. T3 draft for everyone. T4 for Max only, closed.
  `insert into public.tasks (id, title, status, mode, assign_all, created_by) values (${L(T.t1)}, 'Individual task', 'open', 'individual', false, ${L(U.admin)}),
    (${L(T.t2)}, 'Group task', 'open', 'group', false, ${L(U.admin)}), (${L(T.t3)}, 'Draft task', 'draft', 'individual', true, ${L(U.admin)}),
    (${L(T.t4)}, 'Closed task', 'closed', 'individual', false, ${L(U.admin)});`,
  `insert into public.task_groups (task_id, group_id) values (${L(T.t1)}, ${L(G.g1)}), (${L(T.t2)}, ${L(G.g1)});`,
  `insert into public.task_members (task_id, member_id) values (${L(T.t4)}, ${L(U.m3)});`,
  `insert into public.task_parts (id, task_id, title, deadline, position) values (${L(P.p1)}, ${L(T.t1)}, 'Part 1', now() - interval '1 day', 1),
    (${L(P.p2)}, ${L(T.t1)}, 'Part 2', now() + interval '5 days', 2), (${L(P.p3)}, ${L(T.t2)}, 'Poster', now() + interval '5 days', 1),
    (${L(P.p4)}, ${L(T.t3)}, 'Draft part', now() + interval '5 days', 1), (${L(P.p5)}, ${L(T.t4)}, 'Closed part', now() + interval '5 days', 1);`,
].join('\n');

const ids = (rows, k = 'id') => rows.map(r => r[k]).sort();
module.exports = { withTx, U, G, T, P, ids, assert };
