// M8 (Gap, 3 Dec 2026): a group's lead manages every card in her own group's projects (Ploy = AOMI lead adds Yanida herself).
// Fixture (lib.js): admin; Group One = lead, m1, m2; Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');

const proj = async (as, group) => (await as(U.admin, `insert into public.projects (name, kind, owner_id, group_id) values ('P', 'study', $1, $2) returning *`, [U.admin, group]))[0];
const stage = async (as, p) => (await as(U.admin, `insert into public.stages (project_id, name, position) values ($1, 'S', 1) returning *`, [p.id]))[0];
const card = async (as, s) => (await as(U.admin, `insert into public.tasks (title, status, stage_id, owner_id) values ('Admin made this', 'open', $1, $2) returning *`, [s.id, U.admin]))[0];

test('M8a a lead edits and assigns a card in her own group\'s project even though the admin made it', () => withTx(async ({ as }) => {
  const c = await card(as, await stage(as, await proj(as, G.g1)));
  assert.equal((await as(U.lead, "update public.tasks set title = 'Renamed by lead' where id = $1 returning 1", [c.id])).length, 1);
  await as(U.lead, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [c.id, U.m1]);
  assert.equal((await as(U.admin, 'select 1 from public.task_members where task_id = $1 and member_id = $2', [c.id, U.m1])).length, 1);
  await as(U.lead, "insert into public.task_parts (task_id, title, deadline) values ($1, 'A part', now() + interval '2 days')", [c.id]);
}));

test('M8b a lead cannot touch cards in another group\'s project or a lab-wide project; a plain member cannot touch any', () => withTx(async ({ as, refused }) => {
  const other = await card(as, await stage(as, await proj(as, G.g2)));
  const lab = await card(as, await stage(as, await proj(as, null)));
  const mine = await card(as, await stage(as, await proj(as, G.g1)));
  for (const c of [other, lab]) {
    assert.equal((await as(U.lead, "update public.tasks set title = 'x' where id = $1 returning 1", [c.id])).length, 0);
    await refused(as(U.lead, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [c.id, U.m1]));
  }
  assert.equal((await as(U.m1, "update public.tasks set title = 'x' where id = $1 returning 1", [mine.id])).length, 0);
  await refused(as(U.m1, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [mine.id, U.m2]));
}));

test('M8c a lead still cannot assign people outside the groups she leads', () => withTx(async ({ as, refused }) => {
  const c = await card(as, await stage(as, await proj(as, G.g1)));
  await refused(as(U.lead, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [c.id, U.m3]));   // m3 is Group Two only
}));
