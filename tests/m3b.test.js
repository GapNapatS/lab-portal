// M3b access rules: Facebook-style news (N: AI label, email switch, Read button, admin-only "seen")
// and Discord-style chat slice 1 (D: replies, reactions, edit, unread + mentions). Setup in lib.js.
// Fixture recap: admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');

const CH = { lab: '00000000-0000-4000-e000-000000000001', g1: '00000000-0000-4000-e000-000000000002' };
async function channels(root) {
  await root("insert into public.channels (id, name, group_id, created_by) values ($1, 'general', null, $3), ($2, 'group-one', $4, $3)",
    [CH.lab, CH.g1, U.admin, G.g1]);
}
const post = async (as, uid, ch, body = 'hello', extra = {}) => (await as(uid,
  'insert into public.messages (channel_id, body, reply_to) values ($1, $2, $3) returning *', [ch, body, extra.reply_to || null]))[0];
const ann = async (as, uid = U.admin, group = null) => (await as(uid,
  "insert into public.announcements (title, body, group_id) values ('t', 'x', $1) returning *", [group]))[0];

// ---------- News ----------
test('N1 posts carry an AI-written label (off unless set) and an email switch (on unless set)', () => withTx(async ({ as }) => {
  const a = await ann(as);
  assert.equal(a.ai_written, false); assert.equal(a.email_on_post, true);
  const [b] = await as(U.admin, "insert into public.announcements (title, body, ai_written, email_on_post) values ('t', 'x', true, false) returning *");
  assert.equal(b.ai_written, true); assert.equal(b.email_on_post, false);
}));
test('N2 the Read button: own row only, only on posts you can see, visible to everyone who sees the post, undoable', () => withTx(async ({ as, refused }) => {
  const lab = await ann(as), g1 = await ann(as, U.admin, G.g1);
  await as(U.m1, 'insert into public.announcement_reads (announcement_id) values ($1)', [lab.id]);
  const seen = await as(U.m3, 'select member_id from public.announcement_reads where announcement_id = $1', [lab.id]);
  assert.deepEqual(seen.map(r => r.member_id), [U.m1]);
  await refused(as(U.m3, 'insert into public.announcement_reads (announcement_id) values ($1)', [g1.id]));
  await refused(as(U.m1, 'insert into public.announcement_reads (announcement_id, member_id) values ($1, $2)', [lab.id, U.m2]));
  await refused(as(U.pend, 'insert into public.announcement_reads (announcement_id) values ($1)', [lab.id]));
  assert.equal((await as(U.m2, 'delete from public.announcement_reads where member_id = $1 returning 1', [U.m1])).length, 0);
  assert.equal((await as(U.m1, 'delete from public.announcement_reads where announcement_id = $1 returning 1', [lab.id])).length, 1);
}));
test('N3 "seen" is recorded silently and only the admin can read it (not the member, not a lead)', () => withTx(async ({ as, refused }) => {
  const lab = await ann(as), g1 = await ann(as, U.admin, G.g1);
  await as(U.m1, 'select public.mark_seen($1::uuid[])', [[lab.id, g1.id]]);
  await as(U.m1, 'select public.mark_seen($1::uuid[])', [[lab.id]]);              // again: still one row
  await as(U.m3, 'select public.mark_seen($1::uuid[])', [[g1.id]]);               // cannot see g1: nothing recorded
  for (const u of [U.m1, U.lead, U.m3]) assert.equal((await as(u, 'select 1 from public.announcement_views')).length, 0, u);
  const rows = await as(U.admin, 'select announcement_id, member_id from public.announcement_views order by announcement_id');
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.member_id === U.m1));
  await refused(as(U.m1, 'insert into public.announcement_views (announcement_id, member_id) values ($1, $2)', [lab.id, U.m1]));
  await refused(as(null, 'select public.mark_seen($1::uuid[])', [[lab.id]]));
}));

// ---------- Discord-style chat ----------
test('D1 replies stay inside one channel', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  const m = await post(as, U.m1, CH.g1, 'question?');
  const r = await post(as, U.m2, CH.g1, 'answer', { reply_to: m.id });
  assert.equal(r.reply_to, m.id);
  await refused(post(as, U.m2, CH.lab, 'cross-channel', { reply_to: m.id }));
}));
test('D2 reactions: anyone who can see the message, as themselves; only their own can be removed', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  const m = await post(as, U.m1, CH.g1);
  await as(U.m2, "insert into public.message_reactions (message_id, emoji) values ($1, '👍')", [m.id]);
  await as(U.admin, "insert into public.message_reactions (message_id, emoji) values ($1, '👍')", [m.id]);
  assert.equal((await as(U.m1, 'select 1 from public.message_reactions where message_id = $1', [m.id])).length, 2);
  assert.equal((await as(U.m3, 'select 1 from public.message_reactions where message_id = $1', [m.id])).length, 0);
  await refused(as(U.m3, "insert into public.message_reactions (message_id, emoji) values ($1, '👍')", [m.id]));
  await refused(as(U.m1, "insert into public.message_reactions (message_id, member_id, emoji) values ($1, $2, '🎉')", [m.id, U.m2]));
  await refused(as(U.m2, "insert into public.message_reactions (message_id, emoji) values ($1, '👍')", [m.id]));   // twice
  await refused(as(U.m2, "insert into public.message_reactions (message_id, emoji) values ($1, repeat('x', 40))", [m.id]));
  assert.equal((await as(U.m1, 'delete from public.message_reactions where message_id = $1 returning 1', [m.id])).length, 0);
  assert.equal((await as(U.m2, 'delete from public.message_reactions where message_id = $1 returning 1', [m.id])).length, 1);
}));
test('D3 edit: only the author, only the text, and it is marked edited', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  const m = await post(as, U.m1, CH.g1, 'typo');
  const [e] = await as(U.m1, "update public.messages set body = 'fixed' where id = $1 returning body, edited_at", [m.id]);
  assert.equal(e.body, 'fixed'); assert.ok(e.edited_at);
  assert.equal((await as(U.m2, "update public.messages set body = 'hack' where id = $1 returning 1", [m.id])).length, 0);
  assert.equal((await as(U.admin, "update public.messages set body = 'hack' where id = $1 returning 1", [m.id])).length, 0);
  await refused(as(U.m1, 'update public.messages set channel_id = $2 where id = $1', [m.id, CH.lab]));
  await refused(as(U.m1, 'update public.messages set author_id = $2 where id = $1', [m.id, U.m2]));
}));
test('D4 unread and mention counts per channel; reading clears them; own messages never count', () => withTx(async ({ as, root }) => {
  await channels(root);
  await post(as, U.m1, CH.g1, 'one');
  await post(as, U.m1, CH.g1, `hey <@${U.m2}> look`);
  await post(as, U.m1, CH.lab, 'lab news');
  const un = async (u) => Object.fromEntries((await as(u, 'select * from public.channel_unread()')).map(r => [r.channel_id, [Number(r.unread), Number(r.mentions)]]));
  assert.deepEqual(await un(U.m2), { [CH.g1]: [2, 1], [CH.lab]: [1, 0] });
  assert.deepEqual(await un(U.m1), { [CH.g1]: [0, 0], [CH.lab]: [0, 0] });
  assert.deepEqual(await un(U.m3), { [CH.lab]: [1, 0] });
  await as(U.m2, 'select public.mark_channel_read($1)', [CH.g1]);
  assert.deepEqual((await un(U.m2))[CH.g1], [0, 0]);
  assert.deepEqual(await un(U.pend), {});
}));
test('D6 a reply to your message counts as a mention (Discord pings the person replied to)', () => withTx(async ({ as, root }) => {
  await channels(root);
  const mine = await post(as, U.m2, CH.g1, 'my question');
  await post(as, U.m1, CH.g1, 'reply to Mia', { reply_to: mine.id });
  await post(as, U.m1, CH.g1, `reply and mention <@${U.m2}>`, { reply_to: mine.id });   // counted once
  const r = (await as(U.m2, 'select * from public.channel_unread() where channel_id = $1', [CH.g1]))[0];
  assert.deepEqual([Number(r.unread), Number(r.mentions)], [2, 2]);
}));
test('D5 read positions are private to each member', () => withTx(async ({ as, root }) => {
  await channels(root);
  await as(U.m1, 'select public.mark_channel_read($1)', [CH.g1]);
  assert.equal((await as(U.m1, 'select 1 from public.channel_reads')).length, 1);
  assert.equal((await as(U.m2, 'select 1 from public.channel_reads')).length, 0);
  assert.equal((await as(U.admin, 'select 1 from public.channel_reads')).length, 0);
  await as(U.m3, 'select public.mark_channel_read($1)', [CH.g1]);                 // cannot see it: nothing stored
  assert.equal((await as(U.m3, 'select 1 from public.channel_reads')).length, 0);
}));
