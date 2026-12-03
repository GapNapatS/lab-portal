// Security pass 2, fixes 2 and 3 (3 Dec 2026): signed-out callers get "permission denied", not answers; links must be http(s).
// Fixture (lib.js): admin; Group One = lead, m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, T, assert } = require('./lib.js');

test('SEC1 signed-out callers cannot run helper functions, but the keep-alive ping still works', () => withTx(async ({ as, refused }) => {
  await refused(as(null, 'select public.task_assigned($1, $2)', [T.t1 || U.admin, U.m1]));
  await refused(as(null, 'select public.is_admin()'));
  await refused(as(null, 'select * from public.member_names()'));
  await refused(as(null, 'select * from public.who_submitted()'));
  assert.equal((await as(null, 'select public.ping() as p'))[0].p, 1);
}));

test('SEC2 a function created tomorrow starts closed to signed-out callers', () => withTx(async ({ root }) => {
  await root("create function public.zz_probe() returns int language sql as 'select 1'");
  const [r] = await root("select has_function_privilege('anon', 'public.zz_probe()', 'execute') as anon, has_function_privilege('authenticated', 'public.zz_probe()', 'execute') as authed");
  assert.equal(r.anon, false);
  assert.equal(r.authed, true);
}));

test('SEC3 signed-out callers are refused on every table, even those whose rules return nothing', () => withTx(async ({ as, refused }) => {
  for (const t of ['feedback_items', 'library_folders', 'announcement_photos', 'members', 'tasks']) await refused(as(null, `select 1 from public.${t}`));
}));

test('SEC4 a pending member learns nothing from task_assigned', () => withTx(async ({ as }) => {
  const [t] = await as(U.admin, "insert into public.tasks (title, status, assign_all) values ('All', 'open', true) returning id");
  const r = await as(U.pend, 'select public.task_assigned($1, $2) as a', [t.id, U.m1]);
  assert.equal(r[0].a, false);
  assert.equal((await as(U.m1, 'select public.task_assigned($1, $2) as a', [t.id, U.m1]))[0].a, true);   // active members still work
}));

test('SEC5 links in cards must be http(s): javascript: and data: are refused, https is fine', () => withTx(async ({ as, refused }) => {
  const [p] = await as(U.admin, "insert into public.projects (name, kind, owner_id, group_id) values ('P', 'study', $1, $2) returning id", [U.admin, G.g1]);
  const [s] = await as(U.admin, "insert into public.stages (project_id, name, position) values ($1, 'S', 1) returning id", [p.id]);
  const [c] = await as(U.admin, "insert into public.tasks (title, status, stage_id, owner_id) values ('C', 'open', $1, $2) returning id", [s.id, U.m1]);
  await refused(as(U.m1, "select public.mark_card_done($1, 'n', 'javascript:alert(1)', null, null)", [c.id]));
  await refused(as(U.m1, "select public.mark_card_done($1, 'n', 'data:text/html,x', null, null)", [c.id]));
  await refused(as(U.admin, "update public.tasks set brief_url = 'JavaScript:alert(1)' where id = $1", [c.id]));
  await as(U.admin, "update public.tasks set brief_url = 'https://example.org/brief.pdf' where id = $1", [c.id]);
  await as(U.m1, "select public.mark_card_done($1, 'n', 'https://example.org/evidence', null, null)", [c.id]);
}));
