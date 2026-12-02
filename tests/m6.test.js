// M6 access rules: pinned messages, role mentions, custom emoji, polls (Gap, 2 Dec 2026).
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const CH = { lab: '00000000-0000-4000-e000-000000000001', g1: '00000000-0000-4000-e000-000000000002' };
const chans = (root) => root("insert into public.channels (id, name, group_id, created_by) values ($1, 'general', null, $3), ($2, 'group-one', $4, $3)", [CH.lab, CH.g1, U.admin, G.g1]);
const say = (as, u, ch, body) => as(u, 'insert into public.messages (channel_id, body) values ($1, $2) returning *', [ch, body]);
const poll = (as, u, ch, o = {}) => as(u, 'select public.create_poll($1, $2, $3, $4, $5, $6) as id', [ch, o.q || 'Lunch?', o.opts || ['Noodles', 'Rice', 'Salad'], !!o.multi, !!o.anon, o.closes || null]);
const pollOf = async (as, u, mid) => (await as(u, 'select * from public.polls where message_id = $1', [mid]))[0];
const optsOf = (as, u, pid) => as(u, 'select * from public.poll_options where poll_id = $1 order by pos', [pid]);

// ---- pins ----
test('PN1 admin and lead pin and unpin; a plain member cannot; a lead cannot pin where she cannot see', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const m = (await say(as, U.m1, CH.g1, 'important'))[0];
  await refused(as(U.m1, 'select public.set_pin($1, true)', [m.id]));
  await as(U.lead, 'select public.set_pin($1, true)', [m.id]);
  const r = (await as(U.m2, 'select pinned_at, pinned_by from public.messages where id = $1', [m.id]))[0];
  assert.ok(r.pinned_at); assert.equal(r.pinned_by, U.lead);
  await as(U.admin, 'select public.set_pin($1, false)', [m.id]);
  assert.equal((await as(U.m2, 'select pinned_at from public.messages where id = $1', [m.id]))[0].pinned_at, null);
  const hidden = (await say(as, U.admin, CH.g1, 'only group one'))[0];
  await root('update public.channels set group_id = $1 where id = $2', [G.g2, CH.g1]);
  await refused(as(U.lead, 'select public.set_pin($1, true)', [hidden.id]));   // Group Two's channel now
}));

test('PN2 nobody can pin by editing the row directly', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const m = (await say(as, U.admin, CH.lab, 'x'))[0];
  await refused(as(U.admin, 'update public.messages set pinned_at = now() where id = $1', [m.id]));
}));

// ---- role mentions ----
const un = async (as, u) => Object.fromEntries((await as(u, 'select * from public.channel_unread()')).map(r => [r.channel_id, [Number(r.unread), Number(r.mentions)]]));

test('RM1 a group mention pings its members only; an admins mention pings admins only', () => withTx(async ({ as, root }) => {
  await chans(root);
  await say(as, U.admin, CH.lab, `news for <@&${G.g1}>`);
  assert.deepEqual((await un(as, U.m1))[CH.lab], [1, 1]);
  assert.deepEqual((await un(as, U.lead))[CH.lab], [1, 1]);
  assert.deepEqual((await un(as, U.m3))[CH.lab], [1, 0]);       // Group Two sees the message, no ping
  await say(as, U.m1, CH.lab, 'ping <@&admins>');
  assert.deepEqual((await un(as, U.admin))[CH.lab], [1, 1]);
  assert.deepEqual((await un(as, U.m2))[CH.lab], [2, 1]);       // m2: group news pinged, admins mention did not
}));

// ---- custom emoji ----
test('CE1 active members add emoji as themselves in their own folder; names are tidy; outsiders cannot', () => withTx(async ({ as, refused }) => {
  const add = (u, name, path) => as(u, 'insert into public.custom_emoji (name, path) values ($1, $2) returning *', [name, path]);
  assert.equal((await add(U.m1, 'party_gap', `${U.m1}/1.png`))[0].created_by, U.m1);
  await refused(add(U.m1, 'party_gap', `${U.m1}/2.png`));        // name taken
  await refused(add(U.m1, 'Bad Name', `${U.m1}/3.png`));         // shape
  await refused(add(U.m1, 'okname', `${U.m2}/4.png`));           // someone else's folder
  await refused(add(U.pend, 'pending', `${U.pend}/1.png`));
  await refused(as(U.m1, 'insert into public.custom_emoji (name, path, created_by) values ($1, $2, $3)', ['sneaky', `${U.m2}/1.png`, U.m2]));
}));

test('CE2 members read the library; only the maker or an admin deletes; anon sees nothing', () => withTx(async ({ as, root }) => {
  await root("insert into public.custom_emoji (name, path, created_by) values ('yay', $1, $2)", [`${U.m1}/y.png`, U.m1]);
  assert.equal((await as(U.m3, 'select 1 from public.custom_emoji')).length, 1);
  assert.equal((await as(null, 'select 1 from public.custom_emoji').catch(() => [])).length, 0);
  assert.equal((await as(U.m2, "delete from public.custom_emoji where name = 'yay' returning 1")).length, 0);
  assert.equal((await as(U.admin, "delete from public.custom_emoji where name = 'yay' returning 1")).length, 1);
}));

test('CE3 a :name: reaction fits the reaction column', () => withTx(async ({ as, root }) => {
  await chans(root);
  const m = (await say(as, U.m1, CH.lab, 'hi'))[0];
  await as(U.m2, 'insert into public.message_reactions (message_id, emoji) values ($1, $2)', [m.id, ':party_gap12:']);
}));

// ---- polls ----
test('PL1 a member makes a poll in a channel she sees: one message, one poll, ordered choices; not elsewhere', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const mid = (await poll(as, U.m1, CH.lab))[0].id;
  const p = await pollOf(as, U.m2, mid);
  assert.equal(p.question, 'Lunch?'); assert.equal(p.created_by, U.m1); assert.equal(p.multi, false);
  assert.deepEqual((await optsOf(as, U.m2, p.id)).map(o => o.label), ['Noodles', 'Rice', 'Salad']);
  assert.equal((await as(U.m2, 'select body from public.messages where id = $1', [mid]))[0].body, '📊 Lunch?');
  await refused(poll(as, U.m3, CH.g1));          // Group Two cannot see group-one
  await refused(poll(as, U.pend, CH.lab));
  await refused(poll(as, U.m1, CH.lab, { opts: ['only one'] }));
  await refused(poll(as, U.m1, CH.lab, { opts: ['a', ' ', ''] }));
  await refused(poll(as, U.m1, CH.lab, { q: ' ' }));
  await refused(poll(as, U.m1, CH.lab, { closes: '2020-01-01T00:00:00Z' }));
  assert.equal((await as(U.m3, 'select 1 from public.polls where message_id = $1', [(await poll(as, U.m1, CH.g1))[0].id])).length, 0);   // hidden from Group Two
}));

test('PL2 single choice: one vote each, changing replaces it; outsiders cannot vote; table cannot be written directly', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const mid = (await poll(as, U.admin, CH.lab))[0].id, p = await pollOf(as, U.m1, mid), o = await optsOf(as, U.m1, p.id);
  await as(U.m1, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]);
  await as(U.m1, 'select public.cast_vote($1, $2)', [p.id, [o[1].id]]);       // changed mind
  await as(U.m2, 'select public.cast_vote($1, $2)', [p.id, [o[1].id]]);
  await refused(as(U.m1, 'select public.cast_vote($1, $2)', [p.id, [o[0].id, o[1].id]]));   // one choice only
  const res = await as(U.m3, 'select * from public.poll_results($1)', [p.id]);
  assert.deepEqual(res.map(r => Number(r.votes)), [0, 2, 0]);
  await refused(as(U.pend, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]));
  await refused(as(U.m1, 'insert into public.poll_votes (poll_id, option_id, member_id) values ($1, $2, $3)', [p.id, o[2].id, U.m1]));
  await refused(as(U.m1, 'update public.polls set question = $2 where id = $1', [p.id, 'hacked']));
  await refused(as(U.m1, 'select public.cast_vote($1, $2)', [p.id, ['00000000-0000-4000-f000-000000000009']]));   // not a choice here
}));

test('PL3 multiple choice takes several; retracting works; a vote in a poll one cannot see is refused', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const mid = (await poll(as, U.lead, CH.g1, { multi: true }))[0].id, p = await pollOf(as, U.lead, mid), o = await optsOf(as, U.lead, p.id);
  await as(U.m1, 'select public.cast_vote($1, $2)', [p.id, [o[0].id, o[2].id]]);
  assert.deepEqual((await as(U.m2, 'select * from public.poll_results($1)', [p.id])).map(r => Number(r.votes)), [1, 0, 1]);
  await as(U.m1, 'select public.cast_vote($1, $2)', [p.id, []]);
  assert.deepEqual((await as(U.m2, 'select * from public.poll_results($1)', [p.id])).map(r => Number(r.votes)), [0, 0, 0]);
  await refused(as(U.m3, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]));
  assert.equal((await as(U.m3, 'select * from public.poll_results($1)', [p.id])).length, 0);
}));

test('PL4 names are shown on open polls and hidden on anonymous ones, for everybody including the maker and admin', () => withTx(async ({ as, root }) => {
  await chans(root);
  const open = await pollOf(as, U.m1, (await poll(as, U.m1, CH.lab))[0].id), anon = await pollOf(as, U.m1, (await poll(as, U.m1, CH.lab, { anon: true }))[0].id);
  for (const p of [open, anon]) { const o = await optsOf(as, U.m1, p.id); await as(U.m2, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]); }
  assert.deepEqual((await as(U.m1, 'select * from public.poll_results($1)', [open.id]))[0].voters, [U.m2]);
  for (const u of [U.m1, U.admin, U.m2]) assert.equal((await as(u, 'select * from public.poll_results($1)', [anon.id]))[0].voters, null);
  assert.equal((await as(U.admin, 'select 1 from public.poll_votes where poll_id = $1', [anon.id])).length, 0);   // table shows only your own vote
  assert.equal((await as(U.m2, 'select 1 from public.poll_votes where poll_id = $1', [anon.id])).length, 1);
}));

test('PL5 a closing time shuts voting; the maker or an admin can close early; others cannot', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  const p = await pollOf(as, U.m1, (await poll(as, U.m1, CH.lab, { closes: new Date(Date.now() + 3600e3).toISOString() }))[0].id), o = await optsOf(as, U.m1, p.id);
  await as(U.m2, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]);
  await refused(as(U.m2, 'select public.close_poll($1)', [p.id]));
  await as(U.m1, 'select public.close_poll($1)', [p.id]);
  await refused(as(U.m2, 'select public.cast_vote($1, $2)', [p.id, [o[1].id]]));
  assert.deepEqual((await as(U.m2, 'select * from public.poll_results($1)', [p.id])).map(r => Number(r.votes)), [1, 0, 0]);   // results stay
  const q = await pollOf(as, U.m1, (await poll(as, U.m1, CH.lab))[0].id);
  await as(U.admin, 'select public.close_poll($1)', [q.id]);
  await root("update public.polls set closes_at = now() - interval '1 minute' where id = $1", [p.id]);
}));

test('PL6 deleting the message removes the poll and its votes', () => withTx(async ({ as, root }) => {
  await chans(root);
  const mid = (await poll(as, U.m1, CH.lab))[0].id, p = await pollOf(as, U.m1, mid), o = await optsOf(as, U.m1, p.id);
  await as(U.m2, 'select public.cast_vote($1, $2)', [p.id, [o[0].id]]);
  await as(U.m1, 'delete from public.messages where id = $1', [mid]);
  assert.equal((await root('select count(*)::int n from public.polls where id = $1', [p.id]))[0].n, 0);
  assert.equal((await root('select count(*)::int n from public.poll_votes where poll_id = $1', [p.id]))[0].n, 0);
}));

test('RM2 older mentions still work next to role mentions: a named mention, @everyone and a reply ping', () => withTx(async ({ as, root }) => {
  await chans(root);
  await say(as, U.admin, CH.lab, `hi <@${U.m1}>`);
  await say(as, U.admin, CH.lab, 'all <@everyone>');
  const mine = (await say(as, U.m2, CH.lab, 'my post'))[0];
  await as(U.m1, 'insert into public.messages (channel_id, body, reply_to) values ($1, $2, $3)', [CH.lab, 'answer', mine.id]);
  assert.deepEqual((await un(as, U.m1))[CH.lab], [3, 2]);   // named + everyone; the reply was to m2
  assert.deepEqual((await un(as, U.m2))[CH.lab], [3, 2]);   // everyone + the reply to her post
}));
