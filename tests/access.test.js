// Access-rule tests for the Lab Portal database (behaviour table B1-B15, R1-R3, leads L1-L3).
// Runs against the real Supabase database, but every test runs inside a transaction that is
// ROLLED BACK, so nothing is ever left behind. If the schema is not there yet, the migration
// files are applied inside the same transaction first (tests-first workflow).
// Run: node --test tests/   (needs SUPABASE_DB_PASSWORD in the environment)
const test = require('node:test');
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
    await c.query('begin');
    const has = await c.query("select to_regclass('public.submissions') is not null as ok");
    if (!has.rows[0].ok) for (const f of fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
      await c.query(fs.readFileSync(path.join(MIG, f), 'utf8'));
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
const sub = (as, uid, part, text = 'my answer') => as(uid, 'insert into public.submissions (part_id, text) values ($1, $2) returning *', [part, text]);

// ---------- Joining (R1-R3) ----------
test('R1 a new Google account can ask to join; role, status and email are forced, not chosen', () => withTx(async ({ as }) => {
  const [r] = await as(U.stranger, `insert into public.members (id, email, name, role, status) values ($1, 'fake@x.example', '  New   Person ', 'admin', 'active') returning id, email, name, role, status`, [U.stranger]);
  assert.equal(r.role, 'member'); assert.equal(r.status, 'pending');
  assert.equal(r.email, 'stranger@test.example'); assert.equal(r.name, 'New Person');
}));
test('R1b a join request naming the id of another person becomes your own request; theirs is untouched', () => withTx(async ({ as, root }) => {
  const [r] = await as(U.stranger, "insert into public.members (id, email, name) values ($1, 'x@x.example', 'Sneaky') returning id, status", [U.m1]);
  assert.equal(r.id, U.stranger); assert.equal(r.status, 'pending');
  const [m1] = await root('select name, status from public.members where id = $1', [U.m1]);
  assert.equal(m1.name, 'Mo One'); assert.equal(m1.status, 'active');
}));
test('R2 join form: empty name or bad personal email refused', () => withTx(async ({ as, refused }) => {
  await refused(as(U.stranger, "insert into public.members (id, email, name) values ($1, 'x', '   ')", [U.stranger]));
  await refused(as(U.stranger, "insert into public.members (id, email, name, personal_email) values ($1, 'x', 'Ok Name', 'not-an-email')", [U.stranger]));
}));
test('R3 pending and removed members see no tasks and cannot submit', () => withTx(async ({ as, refused }) => {
  assert.deepEqual(await as(U.pend, 'select id from public.tasks'), []);
  assert.deepEqual(await as(U.gone, 'select id from public.tasks'), []);
  await refused(sub(as, U.pend, P.p2));
  await refused(sub(as, U.gone, P.p2));
}));
test('R3b a member cannot promote or approve themselves; admin can approve', () => withTx(async ({ as }) => {
  await as(U.pend, "update public.members set status = 'active', role = 'admin' where id = $1", [U.pend]);
  await as(U.m1, "update public.members set role = 'admin' where id = $1", [U.m1]);
  const rows = await as(U.admin, 'select id, role, status from public.members where id = any($1)', [[U.pend, U.m1]]);
  assert.deepEqual(rows.map(r => r.role + '/' + r.status).sort(), ['member/active', 'member/pending']);
  await as(U.admin, "update public.members set status = 'active' where id = $1", [U.pend]);
  const [p] = await as(U.admin, 'select status from public.members where id = $1', [U.pend]);
  assert.equal(p.status, 'active');
}));

// ---------- Seeing tasks (B1, B2, B7, B8) ----------
test('B1/B7 a member sees exactly the tasks assigned to them (group or by name), not drafts', () => withTx(async ({ as }) => {
  assert.deepEqual(ids(await as(U.m1, 'select id from public.tasks')), [T.t1, T.t2].sort());
  assert.deepEqual(ids(await as(U.m3, 'select id from public.tasks')), [T.t4]);
}));
test('B2 an account with no member row sees nothing', () => withTx(async ({ as }) => {
  assert.deepEqual(await as(U.stranger, 'select id from public.tasks'), []);
  assert.deepEqual(await as(U.stranger, 'select id from public.task_parts'), []);
}));
test('B2b anonymous visitors see nothing at all', () => withTx(async ({ as }) => {
  for (const t of ['tasks', 'task_parts', 'submissions', 'members', 'groups']) {
    const r = await as(null, `select * from public.${t}`).catch(() => []);
    assert.deepEqual(r, [], t);
  }
}));
test('B8 drafts are hidden from members and shown to the admin', () => withTx(async ({ as }) => {
  assert.equal((await as(U.m1, 'select id from public.tasks where id = $1', [T.t3])).length, 0);
  assert.equal((await as(U.admin, 'select id from public.tasks')).length, 4);
}));

// ---------- Submitting (B9, B10, B11) ----------
test('B9 a member submits text; owner and time are set by the server, not the browser', () => withTx(async ({ as }) => {
  const [r] = await as(U.m1, "insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'hi', '2000-01-01') returning *", [P.p2, U.m2]);
  assert.equal(r.member_id, U.m1); assert.equal(r.task_id, T.t1);
  assert.ok(Math.abs(new Date(r.submitted_at) - Date.now()) < 120000);
}));
test('B9b refused: not assigned, closed task, draft task, empty submission', () => withTx(async ({ as, refused }) => {
  await refused(sub(as, U.m3, P.p1));            // Max is not in Group One
  await refused(sub(as, U.m3, P.p5));            // closed
  await refused(sub(as, U.m1, P.p4));            // draft
  await refused(sub(as, U.m1, P.p2, ''));        // nothing in it
}));
test('B9c submissions cannot be edited or deleted by members (versions are kept)', () => withTx(async ({ as }) => {
  const [r] = await sub(as, U.m1, P.p2);
  await as(U.m1, "update public.submissions set text = 'changed' where id = $1", [r.id]).catch(() => {});
  await as(U.m1, 'delete from public.submissions where id = $1', [r.id]).catch(() => {});
  const [still] = await as(U.m1, 'select text from public.submissions where id = $1', [r.id]);
  assert.equal(still.text, 'my answer');
}));
test('B10 resubmitting keeps both versions; the grid counts the latest', () => withTx(async ({ as, root }) => {
  await root("insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'v1', now() - interval '3 days')", [P.p1, U.m1]);
  await root("insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'v2', now() - interval '2 hours')", [P.p1, U.m1]);
  const g = await as(U.admin, 'select * from public.who_submitted() where part_id = $1 and member_id = $2', [P.p1, U.m1]);
  assert.equal(g[0].versions, 2); assert.equal(g[0].status, 'late'); // latest (v2) is after the deadline
}));
test('B11 exactly on the deadline is on time; one second after is late', () => withTx(async ({ as, root }) => {
  await root("update public.task_parts set deadline = '2026-12-11 17:00+07' where id = $1", [P.p1]);
  await root("insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'x', '2026-12-11 17:00:00+07'), ($1, $3, 'x', '2026-12-11 17:00:01+07')", [P.p1, U.m1, U.m2]);
  const g = await as(U.admin, 'select member_id, status from public.who_submitted() where part_id = $1', [P.p1]);
  const st = Object.fromEntries(g.map(r => [r.member_id, r.status]));
  assert.equal(st[U.m1], 'on-time'); assert.equal(st[U.m2], 'late');
}));

// ---------- Who sees whose work (B4, B5, B6) ----------
test('B4 on an individual task, members see only their own submission', () => withTx(async ({ as }) => {
  await sub(as, U.m1, P.p2); await sub(as, U.m2, P.p2);
  assert.deepEqual(ids(await as(U.m2, 'select member_id from public.submissions'), 'member_id'), [U.m2]);
}));
test('B5 on a group task, group mates see each other; other groups do not', () => withTx(async ({ as }) => {
  await sub(as, U.m1, P.p3);
  assert.equal((await as(U.m2, 'select id from public.submissions where part_id = $1', [P.p3])).length, 1);
  assert.equal((await as(U.m3, 'select id from public.submissions where part_id = $1', [P.p3])).length, 0);
}));
test('B6 the who-submitted grid: admin yes, plain member refused', () => withTx(async ({ as, refused }) => {
  assert.ok((await as(U.admin, 'select * from public.who_submitted()')).length > 0);
  await refused(as(U.m1, 'select * from public.who_submitted()'));
}));

// ---------- Grid statuses (B13) ----------
test('B13 grid cells: on-time, late, missing, not yet due, not assigned; admins, pending and removed left out', () => withTx(async ({ as, root }) => {
  await root("insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'x', now() - interval '2 days')", [P.p1, U.m1]);
  await root("insert into public.submissions (part_id, member_id, text, submitted_at) values ($1, $2, 'x', now())", [P.p1, U.m2]);
  const g = await as(U.admin, 'select * from public.who_submitted()');
  const cell = (p, m) => (g.find(r => r.part_id === p && r.member_id === m) || {}).status;
  assert.equal(cell(P.p1, U.m1), 'on-time');
  assert.equal(cell(P.p1, U.m2), 'late');
  assert.equal(cell(P.p1, U.lead), 'missing');
  assert.equal(cell(P.p2, U.m1), 'pending');
  assert.equal(cell(P.p1, U.m3), 'not-assigned');
  assert.equal(cell(P.p5, U.m3), 'pending');
  const who = new Set(g.map(r => r.member_id));
  for (const u of [U.admin, U.pend, U.gone, U.stranger]) assert.ok(!who.has(u));
  assert.ok(!g.some(r => r.part_id === P.p4), 'draft tasks not in the grid');
}));

// ---------- Leads (L1-L3) ----------
test('L1 a lead sees the grid for their own group only', () => withTx(async ({ as }) => {
  const g = await as(U.lead, 'select distinct member_id from public.who_submitted()');
  assert.deepEqual(ids(g, 'member_id'), [U.lead, U.m1, U.m2].sort());
}));
test('L2 a lead can create a task for their group; not for another group or the whole lab', () => withTx(async ({ as, refused }) => {
  const [t] = await as(U.lead, "insert into public.tasks (title, status, mode) values ('Lead task', 'open', 'individual') returning id, created_by");
  assert.equal(t.created_by, U.lead);
  await as(U.lead, 'insert into public.task_groups (task_id, group_id) values ($1, $2)', [t.id, G.g1]);
  await as(U.lead, "insert into public.task_parts (task_id, title, deadline) values ($1, 'Only part', now() + interval '1 day')", [t.id]);
  await refused(as(U.lead, 'insert into public.task_groups (task_id, group_id) values ($1, $2)', [t.id, G.g2]));
  await refused(as(U.lead, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [t.id, U.m3]));
  await refused(as(U.lead, "insert into public.tasks (title, status, mode, assign_all) values ('Everyone', 'open', 'individual', true)"));
  const hijack = await as(U.lead, "update public.tasks set title = 'hijack' where id = $1 returning id", [T.t1]);
  assert.equal(hijack.length, 0, 'a lead cannot edit a task Gap made');
}));
test('L3 a plain member cannot create tasks', () => withTx(async ({ as, refused }) => {
  await refused(as(U.m1, "insert into public.tasks (title, status, mode) values ('Mine', 'open', 'individual')"));
}));

// ---------- Privacy of the roster ----------
test('P1 members cannot read anyone\'s personal email, and see only group mates', () => withTx(async ({ as, refused }) => {
  await refused(as(U.m1, 'select personal_email from public.members'));
  assert.deepEqual(ids(await as(U.m3, 'select id from public.members')), [U.m3]);
  assert.ok((await as(U.admin, 'select * from public.admin_roster()')).some(r => r.personal_email));
  await refused(as(U.m1, 'select * from public.admin_roster()'));
}));

// ---------- Files (B9 files, B12, storage rules) ----------
const putFile = (as, uid, key) => as(uid, "insert into storage.objects (bucket_id, name, owner_id) values ('submissions', $1, $2) returning name", [key, uid]);
test('B12 files are capped at 20 MB and the file bucket is private', () => withTx(async ({ root }) => {
  const [b] = await root("select public, file_size_limit from storage.buckets where id = 'submissions'");
  assert.equal(b.public, false); assert.equal(Number(b.file_size_limit), 20 * 1024 * 1024);
}));
test('F1 a member uploads only into their own folder of an open task assigned to them', () => withTx(async ({ as, refused }) => {
  await putFile(as, U.m1, `${T.t1}/${U.m1}/a.pdf`);
  await refused(putFile(as, U.m1, `${T.t1}/${U.m2}/a.pdf`));
  await refused(putFile(as, U.m3, `${T.t1}/${U.m3}/a.pdf`));
  await refused(putFile(as, U.m3, `${T.t4}/${U.m3}/a.pdf`)); // closed
}));
test('F2 file reading follows the submission rules (own, group mates on group tasks, admin)', () => withTx(async ({ as }) => {
  await putFile(as, U.m1, `${T.t1}/${U.m1}/a.pdf`);
  await putFile(as, U.m1, `${T.t2}/${U.m1}/b.pdf`);
  const see = async (uid) => (await as(uid, "select name from storage.objects where bucket_id = 'submissions'")).map(r => r.name).sort();
  assert.deepEqual(await see(U.m1), [`${T.t1}/${U.m1}/a.pdf`, `${T.t2}/${U.m1}/b.pdf`].sort());
  assert.deepEqual(await see(U.m2), [`${T.t2}/${U.m1}/b.pdf`]);
  assert.deepEqual(await see(U.m3), []);
  assert.equal((await see(U.admin)).length, 2);
}));
test('F3 a submission may only point at a file in the submitter\'s own folder', () => withTx(async ({ as, refused }) => {
  await refused(as(U.m1, "insert into public.submissions (part_id, file_path, file_name) values ($1, $2, 'x.pdf')", [P.p2, `${T.t1}/${U.m2}/x.pdf`]));
  const [r] = await as(U.m1, "insert into public.submissions (part_id, file_path, file_name) values ($1, $2, 'x.pdf') returning file_path", [P.p2, `${T.t1}/${U.m1}/x.pdf`]);
  assert.ok(r.file_path);
}));

// ---------- Keep-alive ----------
test('K1 the keep-alive ping works without signing in and reveals nothing', () => withTx(async ({ as }) => {
  const [r] = await as(null, 'select public.ping() as v');
  assert.equal(r.v, 1);
}));
