// M3e access rules: the project layer (Gap, 2 Dec 2026). One model for every project: Project > Stage > Card > Part.
// A card is a task (parts, deadlines, submissions and the who-submitted grid stay as they are) placed in a stage
// (a week of a course, or a stage of a study), optionally in a grid column (Lecture / Menti / Lab / Exam).
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3. T1-T4 tasks.
const test = require('node:test');
const { withTx, U, G, T, assert } = require('./lib.js');

const proj = async (as, fields = {}) => (await as(U.admin,
  `insert into public.projects (name, kind, owner_id, group_id) values ($1, $2, $3, $4) returning *`,
  [fields.name || 'Course X', fields.kind || 'course', fields.owner || U.admin, fields.group === undefined ? G.g1 : fields.group]))[0];
const stage = async (as, p, name = 'Week 1', extra = {}) => (await as(U.admin,
  `insert into public.stages (project_id, name, position, phase, is_exam) values ($1, $2, $3, $4, $5) returning *`,
  [p.id, name, extra.position || 1, extra.phase || null, !!extra.is_exam]))[0];
const card = async (as, s, fields = {}) => (await as(U.admin,
  `insert into public.tasks (title, status, stage_id, col, owner_id, due_at) values ($1, $2, $3, $4, $5, $6) returning *`,
  [fields.title || 'Lecture deck', fields.status || 'open', s.id, fields.col || 'Lecture', fields.owner || U.admin, fields.due || null]))[0];
const sees = async (as, u, table, id) => (await as(u, `select 1 from public.${table} where id = $1`, [id])).length === 1;

test('PJ1 only the admin makes projects and stages; members and leads cannot', () => withTx(async ({ as, refused }) => {
  const p = await proj(as);
  await stage(as, p);
  for (const u of [U.lead, U.m1]) {
    await refused(as(u, "insert into public.projects (name, kind, owner_id) values ('x', 'study', $1)", [u]));
    await refused(as(u, "insert into public.stages (project_id, name, position) values ($1, 'x', 2)", [p.id]));
    assert.equal((await as(u, "update public.projects set name = 'hacked' where id = $1 returning 1", [p.id])).length, 0);
  }
  await refused(as(U.admin, "insert into public.projects (name, kind, owner_id) values ('x', 'party', $1)", [U.admin]));   // kind is course | study
}));

test('PJ2 a project is seen by its group, its owner and admins; a lab-wide project by every active member; pending sees none', () => withTx(async ({ as, refused }) => {
  const g1 = await proj(as, { name: 'G1 project' });
  const lab = await proj(as, { name: 'Lab project', group: null, kind: 'study' });
  const owned = await proj(as, { name: 'Owned by m3', group: G.g1, owner: U.m3, kind: 'study' });
  for (const u of [U.admin, U.lead, U.m1, U.m2]) assert.ok(await sees(as, u, 'projects', g1.id), u);
  assert.ok(!(await sees(as, U.m3, 'projects', g1.id)));       // Group Two only
  assert.ok(await sees(as, U.m3, 'projects', owned.id));       // the owner sees it without being in the group
  for (const u of [U.m1, U.m3]) assert.ok(await sees(as, u, 'projects', lab.id), u);
  for (const id of [g1.id, lab.id]) assert.ok(!(await sees(as, U.pend, 'projects', id)));
  await refused(as(null, 'select 1 from public.projects'));     // signed-out: refused outright
}));

test('PJ3 stages follow their project: seen by whoever sees the project', () => withTx(async ({ as }) => {
  const p = await proj(as), s = await stage(as, p);
  assert.ok(await sees(as, U.m1, 'stages', s.id));
  assert.ok(!(await sees(as, U.m3, 'stages', s.id)));
  assert.ok(!(await sees(as, U.pend, 'stages', s.id)));
}));

test('PJ4 every card in a project is visible on the project page to whoever sees the project (drafts stay hidden); submitting still needs an assignment', () => withTx(async ({ as, refused }) => {
  const p = await proj(as), s = await stage(as, p);
  const open = await card(as, s, { title: 'Gap deck' });
  const draft = await card(as, s, { title: 'Hidden', status: 'draft', col: 'Menti' });
  assert.ok(await sees(as, U.m1, 'tasks', open.id));            // not assigned, but in the project's group: sees the card
  assert.ok(!(await sees(as, U.m1, 'tasks', draft.id)));
  assert.ok(!(await sees(as, U.m3, 'tasks', open.id)));         // outside the project: nothing
  const [part] = await as(U.admin, "insert into public.task_parts (task_id, title, deadline) values ($1, 'Deck', now() + interval '3 days') returning id", [open.id]);
  assert.equal((await as(U.m1, 'select 1 from public.task_parts where id = $1', [part.id])).length, 1);
  await refused(as(U.m1, "insert into public.submissions (part_id, text) values ($1, 'mine')", [part.id]));   // seeing is not being assigned
}));

test('PJ5 a card\'s stage fixes its project; a stage of another project is refused; column is one of the grid columns', () => withTx(async ({ as, root, refused }) => {
  const p = await proj(as), s = await stage(as, p);
  const c = await card(as, s);
  assert.equal(c.project_id, p.id);
  const q = await proj(as, { name: 'Other', kind: 'study' });
  await refused(as(U.admin, 'update public.tasks set project_id = $1 where id = $2', [q.id, c.id]));
  await refused(as(U.admin, "insert into public.tasks (title, stage_id, col) values ('x', $1, 'Party')", [s.id]));
  const [t1] = await root('select project_id, stage_id from public.tasks where id = $1', [T.t1]);
  assert.equal(t1.project_id, null); assert.equal(t1.stage_id, null);   // old tasks stay outside any project
}));

test('PJ6 the card\'s owner marks it done only WITH evidence (a note, link or file); the project owner and admins can too; anyone else cannot', () => withTx(async ({ as, refused }) => {
  const p = await proj(as, { owner: U.lead }), s = await stage(as, p);
  const c = await card(as, s, { owner: U.m1 });
  await refused(as(U.m1, 'select public.mark_card_done($1, null, null, null, null)', [c.id]));            // no evidence
  await refused(as(U.m1, "select public.mark_card_done($1, '  ', '', null, null)", [c.id]));              // blank is not evidence
  await refused(as(U.m2, "select public.mark_card_done($1, 'did it', null, null, null)", [c.id]));        // not hers
  await refused(as(U.m3, "select public.mark_card_done($1, 'did it', null, null, null)", [c.id]));
  await as(U.m1, "select public.mark_card_done($1, 'Ran 3 pilots', 'https://example.org/log', null, null)", [c.id]);
  const [row] = await as(U.m2, 'select done_at, done_by, done_note, done_url from public.tasks where id = $1', [c.id]);
  assert.ok(row.done_at); assert.equal(row.done_by, U.m1); assert.equal(row.done_note, 'Ran 3 pilots');   // the group sees the progress
  await as(U.lead, 'select public.reopen_card($1)', [c.id]);                                              // project owner can reopen
  assert.equal((await as(U.m1, 'select done_at from public.tasks where id = $1', [c.id]))[0].done_at, null);
  await refused(as(U.m2, 'select public.reopen_card($1)', [c.id]));
  await as(U.lead, "select public.mark_card_done($1, 'checked', null, null, null)", [c.id]);              // project owner
  await as(U.admin, 'select public.reopen_card($1)', [c.id]);
  await as(U.m1, "select public.mark_card_done($1, null, null, $2, 'pilot.pdf')", [c.id, `${c.id}/${U.m1}/evidence-1.pdf`]);   // a file alone is evidence
}));

test('PJ7 evidence files: the card owner uploads into the card\'s own folder; whoever sees the card can open it; others cannot upload', () => withTx(async ({ as, refused }) => {
  const p = await proj(as), s = await stage(as, p);
  const c = await card(as, s, { owner: U.m1 });
  const key = `${c.id}/${U.m1}/evidence-1.pdf`;
  await as(U.m1, "insert into storage.objects (bucket_id, name, owner_id) values ('submissions', $1, $2)", [key, U.m1]);
  await refused(as(U.m2, "insert into storage.objects (bucket_id, name, owner_id) values ('submissions', $1, $2)", [`${c.id}/${U.m2}/evidence-1.pdf`, U.m2]));
  await refused(as(U.m1, "insert into storage.objects (bucket_id, name, owner_id) values ('submissions', $1, $2)", [`${c.id}/${U.m1}/notes.pdf`, U.m1]));   // evidence- prefix only
  await refused(as(U.m1, "select public.mark_card_done($1, null, null, $2, 'x.pdf')", [c.id, `${c.id}/${U.m2}/evidence-1.pdf`]));   // not her folder
  const seeObj = async (u) => (await as(u, "select 1 from storage.objects where bucket_id = 'submissions' and name = $1", [key])).length === 1;
  assert.ok(await seeObj(U.m2)); assert.ok(await seeObj(U.admin)); assert.ok(!(await seeObj(U.m3)));
}));

test('PJ8 study stages carry a rough phase and a state; only the admin or project owner moves the state', () => withTx(async ({ as, refused }) => {
  const p = await proj(as, { kind: 'study', owner: U.lead });
  const s = await stage(as, p, 'Ethics', { phase: 'Approval' });
  assert.equal(s.state, 'todo');
  await as(U.lead, "update public.stages set state = 'now' where id = $1", [s.id]);
  assert.equal((await as(U.m1, 'select state from public.stages where id = $1', [s.id]))[0].state, 'now');
  assert.equal((await as(U.m1, "update public.stages set state = 'done' where id = $1 returning 1", [s.id])).length, 0);
  await refused(as(U.admin, "update public.stages set state = 'maybe' where id = $1", [s.id]));
}));

// ---------- Channels with hand-picked people (Gap, 2 Dec 2026: "just me and the student", chosen at creation and editable later) ----------
const chan = async (as, name, group = null) => (await as(U.admin, 'insert into public.channels (name, group_id) values ($1, $2) returning id', [name, group]))[0].id;
const seesCh = async (as, u, id) => (await as(u, 'select 1 from public.channels where id = $1', [id])).length === 1;

test('CM1 a channel with picked people is seen only by them (and admins), whatever its group says; others cannot read or post', () => withTx(async ({ as, refused }) => {
  const ch = await chan(as, 'beta-bugs');
  await as(U.admin, 'insert into public.channel_members (channel_id, member_id) values ($1, $2)', [ch, U.m3]);
  assert.ok(await seesCh(as, U.m3, ch)); assert.ok(await seesCh(as, U.admin, ch));
  for (const u of [U.m1, U.lead]) assert.ok(!(await seesCh(as, u, ch)), u);
  await as(U.m3, "insert into public.messages (channel_id, author_id, body) values ($1, $2, 'found a bug')", [ch, U.m3]);
  await refused(as(U.m1, "insert into public.messages (channel_id, author_id, body) values ($1, $2, 'hi')", [ch, U.m1]));
  assert.equal((await as(U.m1, 'select 1 from public.messages where channel_id = $1', [ch])).length, 0);
  assert.deepEqual((await as(U.m3, 'select * from public.channel_unread()')).map(r => r.channel_id).includes(ch), true);
  assert.deepEqual((await as(U.m1, 'select * from public.channel_unread()')).map(r => r.channel_id).includes(ch), false);
}));
test('CM2 only the admin picks people, and can change them later; a channel with nobody picked still follows its group', () => withTx(async ({ as, refused }) => {
  const ch = await chan(as, 'g1-chat', G.g1);
  assert.ok(await seesCh(as, U.m1, ch)); assert.ok(!(await seesCh(as, U.m3, ch)));
  await refused(as(U.lead, 'insert into public.channel_members (channel_id, member_id) values ($1, $2)', [ch, U.m3]));
  await as(U.admin, 'insert into public.channel_members (channel_id, member_id) values ($1, $2)', [ch, U.m3]);
  assert.ok(await seesCh(as, U.m3, ch)); assert.ok(!(await seesCh(as, U.m1, ch)));      // picked people replace the group
  await as(U.admin, 'delete from public.channel_members where channel_id = $1', [ch]);
  assert.ok(await seesCh(as, U.m1, ch)); assert.ok(!(await seesCh(as, U.m3, ch)));      // nobody picked: back to the group
  assert.equal((await as(U.m1, 'select 1 from public.channel_members')).length, 0);
}));
test('CM3 linking an invited name to a sign-in carries over picked channels and the cards and stages they own', () => withTx(async ({ as, root }) => {
  const inv = '00000000-0000-4000-a000-0000000000aa';
  await root("insert into public.members (id, name, status, role) values ($1, 'Ivy Invited', 'invited', 'member')", [inv]);
  const ch = await chan(as, 'ivy-only');
  await as(U.admin, 'insert into public.channel_members (channel_id, member_id) values ($1, $2)', [ch, inv]);
  const p = await proj(as), s = await stage(as, p);
  const c = await card(as, s, { owner: inv });
  await as(U.admin, 'update public.stages set owner_id = $1 where id = $2', [inv, s.id]);
  await root("update public.members set status = 'pending' where id = $1", [U.pend]);
  await as(U.admin, 'select public.link_member($1, $2)', [inv, U.pend]);
  assert.ok(await seesCh(as, U.pend, ch));
  assert.equal((await root('select owner_id from public.tasks where id = $1', [c.id]))[0].owner_id, U.pend);
  assert.equal((await root('select owner_id from public.stages where id = $1', [s.id]))[0].owner_id, U.pend);
}));
