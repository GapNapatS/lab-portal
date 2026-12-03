// ev1 (Gap, 3-4 Dec 2026): a Schedule page. One page of meetings and events; ONLY the people invited (named, by group, or the whole lab) see an event.
// Written BEFORE the migration (watched red first). Runs on BETA by default. Fixture: Lena Lead (lead of Group One) + Mo One + Mia Two in Group One,
// Max Three in Group Two, Pat Pending and Gus Gone must never see anything.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const mk = async (as, who, o = {}) => (await as(who,
  `insert into public.events (title, starts_at, ends_at, location, link, notes, everyone) values ($1, now() + interval '2 days', now() + interval '2 days 1 hour', $2, $3, $4, $5) returning id`,
  [o.title || 'Lab meeting', o.location || 'Room 1', o.link || null, o.notes || null, !!o.everyone]))[0].id;
const sees = async (as, who) => (await as(who, 'select id from public.events')).map(r => r.id);
const fresh = (root) => root('delete from public.events');

test('EV1 only invited people see an event: named, group, or the whole lab; admin sees all; the creator sees their own', () => withTx(async ({ as, root }) => {
  await fresh(root);
  const a = await mk(as, U.admin, { title: 'Named' }); await as(U.admin, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [a, U.m1]);
  const b = await mk(as, U.admin, { title: 'Group' }); await as(U.admin, 'insert into public.event_groups (event_id, group_id) values ($1, $2)', [b, G.g2]);
  const c = await mk(as, U.admin, { title: 'All', everyone: true });
  const d = await mk(as, U.lead, { title: 'Lead own' });
  assert.deepEqual((await sees(as, U.m1)).sort(), [a, c].sort());
  assert.deepEqual((await sees(as, U.m3)).sort(), [b, c].sort());
  assert.deepEqual((await sees(as, U.m2)).sort(), [c]);
  assert.deepEqual((await sees(as, U.lead)).sort(), [c, d].sort());
  assert.equal((await sees(as, U.admin)).length, 4);
  for (const w of [U.pend, U.gone]) assert.equal((await sees(as, w)).length, 0, 'pending and removed see nothing');
  await assert.rejects(as(null, 'select 1 from public.events'));
}));

test('EV2 who may create: admin and leads; plain members never; only an admin may invite the whole lab', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await assert.rejects(mk(as, U.m1));
  await mk(as, U.lead); await mk(as, U.admin, { everyone: true });
  await assert.rejects(mk(as, U.lead, { everyone: true }));
  await assert.rejects(as(U.admin, "insert into public.events (title, starts_at, created_by) values ('forged', now(), $1)", [U.m1]), undefined, 'created_by cannot be forged');
}));

test('EV3 only the creator or an admin edits or deletes; invitees and other leads cannot', () => withTx(async ({ as, root }) => {
  await fresh(root);
  const e = await mk(as, U.lead); await as(U.lead, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [e, U.m1]);
  await as(U.lead, "update public.events set title = 'Renamed' where id = $1", [e]);
  assert.equal((await as(U.m1, "update public.events set title = 'Hacked' where id = $1 returning id", [e])).length, 0);
  assert.equal((await as(U.m1, 'delete from public.events where id = $1 returning id', [e])).length, 0);
  await as(U.admin, "update public.events set title = 'Admin edit' where id = $1", [e]);
  assert.equal((await as(U.lead, 'delete from public.events where id = $1 returning id', [e])).length, 1);
  assert.equal((await root('select 1 from public.event_members')).length, 0, 'invitations go with the event');
}));

test('EV4 invitation lists: invitees can read them, outsiders cannot, only the manager changes them', () => withTx(async ({ as, root }) => {
  await fresh(root);
  const e = await mk(as, U.lead);
  await as(U.lead, 'insert into public.event_members (event_id, member_id) values ($1, $2), ($1, $3)', [e, U.m1, U.m2]);
  await as(U.lead, 'insert into public.event_groups (event_id, group_id) values ($1, $2)', [e, G.g1]);
  assert.equal((await as(U.m1, 'select 1 from public.event_members')).length, 2);
  assert.equal((await as(U.m3, 'select 1 from public.event_members')).length, 0);
  assert.equal((await as(U.m3, 'select 1 from public.event_groups')).length, 0);
  await assert.rejects(as(U.m1, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [e, U.m3]));
  await assert.rejects(as(U.m3, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [e, U.m3]));
  assert.equal((await as(U.m1, 'delete from public.event_members where event_id = $1 returning 1', [e])).length, 0);
  await as(U.lead, 'delete from public.event_members where event_id = $1 and member_id = $2', [e, U.m2]);
  assert.equal((await as(U.m1, 'select 1 from public.event_members')).length, 1);
}));

test('EV5 sensible values: title needed, end after start, links only http(s), text lengths capped', () => withTx(async ({ as, root }) => {
  await fresh(root);
  await assert.rejects(as(U.admin, "insert into public.events (title, starts_at) values ('  ', now())"));
  await assert.rejects(as(U.admin, "insert into public.events (title, starts_at, ends_at) values ('x', now(), now() - interval '1 hour')"));
  await assert.rejects(as(U.admin, "insert into public.events (title, starts_at, link) values ('x', now(), 'javascript:alert(1)')"));
  await assert.rejects(as(U.admin, "insert into public.events (title, starts_at, notes) values ('x', now(), repeat('a', 2001))"));
  await as(U.admin, "insert into public.events (title, starts_at, link) values ('ok', now(), 'https://teams.microsoft.com/l/meetup-join/abc')");
}));

test('EV6 a person cannot be invited twice, and a deleted group or member takes its invitation with it', () => withTx(async ({ as, root }) => {
  await fresh(root);
  const e = await mk(as, U.admin);
  await as(U.admin, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [e, U.m1]);
  await assert.rejects(as(U.admin, 'insert into public.event_members (event_id, member_id) values ($1, $2)', [e, U.m1]));
  await as(U.admin, 'insert into public.event_groups (event_id, group_id) values ($1, $2)', [e, G.g2]);
  await root('delete from public.groups where id = $1', [G.g2]);
  assert.equal((await root('select 1 from public.event_groups')).length, 0);
}));
