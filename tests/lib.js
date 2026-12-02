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
  user: 'postgres.' + REF, password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false },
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

async function withTx(fn) {
  const c = new Client(conn); await c.connect();
  try {
    // ISS (2 Dec 2026): a hung test kept its migration locks for 9 minutes and the live site stopped loading.
    // A test transaction now ends itself after 30 s idle, and never waits more than 10 s for a lock.
    await c.query("set idle_in_transaction_session_timeout = '30s'"); await c.query("set lock_timeout = '10s'");
    await c.query('begin');
    // apply any migration file the live database has not had yet (tests-first: new rules are tried before pushing)
    const done = new Set((await c.query('select version from supabase_migrations.schema_migrations')).rows.map(r => r.version));
    for (const f of fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
      if (!done.has(f.split('_')[0])) await c.query(fs.readFileSync(path.join(MIG, f), 'utf8'));
    // live content (e.g. Gap's own test post and channel) must not change test counts: hide it inside this
    // transaction only; the rollback below puts every live row back untouched
    await c.query('delete from public.announcements; delete from public.channels; delete from public.library_files; delete from public.tasks'); await c.query('delete from public.projects');
    await fixture(c);
    await fn(helpers(c));
  } finally { try { await c.query('rollback'); } finally { await c.end(); } }
}

let sp = 0;
function helpers(c) {
  // Run sql as a signed-in user (uid) or as anon (uid = null); errors are rolled back to a savepoint and rethrown.
  async function as(uid, sql, params = []) {
    const name = 'sp' + (++sp);
    await c.query('savepoint ' + name);
    try {
      if (uid) {
        await c.query('set local role authenticated');
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]);
      } else {
        await c.query('set local role anon');
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'anon' })]);
      }
      const r = await c.query(sql, params);
      await c.query('reset role'); await c.query("select set_config('request.jwt.claims', '', true)");
      await c.query('release savepoint ' + name);
      return r.rows;
    } catch (e) { await c.query('rollback to savepoint ' + name); await c.query('reset role'); throw e; }
  }
  const root = async (sql, params = []) => (await c.query(sql, params)).rows;
  const refused = async (p) => { await assert.rejects(p); };
  return { as, root, refused };
}

async function fixture(c) {
  const q = (s, p) => c.query(s, p);
  for (const [k, id] of Object.entries(U))
    await q("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')", [id, k + '@test.example']);
  const mem = [[U.admin, 'Admin Person', 'admin', 'active'], [U.lead, 'Lena Lead', 'member', 'active'],
    [U.m1, 'Mo One', 'member', 'active'], [U.m2, 'Mia Two', 'member', 'active'], [U.m3, 'Max Three', 'member', 'active'],
    [U.pend, 'Pat Pending', 'member', 'pending'], [U.gone, 'Gus Gone', 'member', 'removed']];
  for (const [id, name, role, status] of mem)
    await q('insert into public.members (id, email, name, role, status, personal_email) values ($1, $2, $3, $4, $5, $6)',
      [id, Object.keys(U).find(k => U[k] === id) + '@test.example', name, role, status, 'private-' + name.split(' ')[0].toLowerCase() + '@mail.example']);
  await q("insert into public.groups (id, name) values ($1, 'Group One'), ($2, 'Group Two')", [G.g1, G.g2]);
  await q(`insert into public.group_members (group_id, member_id, is_lead) values
    ($1, $3, true), ($1, $4, false), ($1, $5, false), ($1, $8, false), ($2, $6, false), ($1, $7, false)`,
    [G.g1, G.g2, U.lead, U.m1, U.m2, U.m3, U.gone, U.pend]);
  // T1 individual, Group One, open: P1 deadline passed, P2 future. T2 group-shared, Group One, open.
  // T3 draft for everyone. T4 for Max only, closed.
  await q(`insert into public.tasks (id, title, status, mode, assign_all, created_by) values
    ($1, 'Individual task', 'open', 'individual', false, $5), ($2, 'Group task', 'open', 'group', false, $5),
    ($3, 'Draft task', 'draft', 'individual', true, $5), ($4, 'Closed task', 'closed', 'individual', false, $5)`,
    [T.t1, T.t2, T.t3, T.t4, U.admin]);
  await q('insert into public.task_groups (task_id, group_id) values ($1, $3), ($2, $3)', [T.t1, T.t2, G.g1]);
  await q('insert into public.task_members (task_id, member_id) values ($1, $2)', [T.t4, U.m3]);
  await q(`insert into public.task_parts (id, task_id, title, deadline, position) values
    ($1, $6, 'Part 1', now() - interval '1 day', 1), ($2, $6, 'Part 2', now() + interval '5 days', 2),
    ($3, $7, 'Poster', now() + interval '5 days', 1), ($4, $8, 'Draft part', now() + interval '5 days', 1),
    ($5, $9, 'Closed part', now() + interval '5 days', 1)`,
    [P.p1, P.p2, P.p3, P.p4, P.p5, T.t1, T.t2, T.t3, T.t4]);
}


const ids = (rows, k = 'id') => rows.map(r => r[k]).sort();
module.exports = { withTx, U, G, T, P, ids, assert };
