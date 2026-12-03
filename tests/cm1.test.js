// cm1 (Gap, 3-4 Dec 2026): every chat notifies like a normal chat app, and each member can mute a chat for a chosen time.
// Written BEFORE the migration (watched red first). Runs on BETA by default. Fixture: Lena Lead + Mo One + Mia Two in Group One,
// Max Three in Group Two, Pat Pending (in Group One, pending) and Gus Gone (removed) must never be notified.
// Privacy rule kept from row 15b: the bell carries the CHANNEL NAME only, never message text.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const CH = '00000000-0000-4000-e000-0000000000d1';
const FIX = Object.values(U);
const chan = (root, gid = G.g1) => root("insert into public.channels (id, name, group_id, created_by) values ($1, 'ra-chat', $2, $3)", [CH, gid, U.admin]);
const say = (root, who, body) => root('insert into public.messages (channel_id, author_id, body) values ($1, $2, $3) returning id', [CH, who, body]).then(r => r[0].id);
const heard = async (root, kind = 'chat') => (await root('select member_id, title, target, kind from public.notifications where kind = $1 and member_id = any($2)', [kind, FIX]));
const who = (rows) => rows.map(r => r.member_id).sort();
const fresh = (root) => root('delete from public.notifications');

test('CM1 a message in a group chat notifies everyone who can see it except the author; channel name only', () => withTx(async ({ root }) => {
  await fresh(root); await chan(root);
  await say(root, U.m1, 'secret words about the experiment');
  const n = await heard(root);
  assert.deepEqual(who(n), [U.admin, U.lead, U.m2].sort());          // admin sees every channel; Max is in Group Two; pending and removed hear nothing
  assert.ok(n.every(r => r.title === 'ra-chat' && r.target === 'chan:' + CH));
  assert.ok(n.every(r => !JSON.stringify(r).includes('secret')), 'message text never goes into a notice');
}));

test('CM2 a whole-lab channel reaches every active member', () => withTx(async ({ root }) => {
  await fresh(root); await chan(root, null);
  await say(root, U.admin, 'hello all');
  assert.deepEqual(who(await heard(root)), [U.lead, U.m1, U.m2, U.m3].sort());
}));

test('CM3 one unread notice per channel per person; opening the channel clears it; the next message notifies again', () => withTx(async ({ root, as }) => {
  await fresh(root); await chan(root);
  await say(root, U.m1, 'one'); await say(root, U.m1, 'two'); await say(root, U.m1, 'three');
  assert.equal((await heard(root)).filter(r => r.member_id === U.m2).length, 1);
  await as(U.m2, 'select public.mark_channel_read($1)', [CH]);
  assert.equal((await heard(root)).filter(r => r.member_id === U.m2).length, 0, 'reading the channel clears its chat notice');
  assert.equal((await heard(root)).filter(r => r.member_id === U.lead).length, 1, "someone else's stays");
  await say(root, U.m1, 'four');
  assert.equal((await heard(root)).filter(r => r.member_id === U.m2).length, 1);
}));

test('CM4 a notice already marked read in the bell does not stop the next message from notifying', () => withTx(async ({ root, as }) => {
  await fresh(root); await chan(root);
  await say(root, U.m1, 'one');
  await as(U.m2, 'select public.mark_notifications_read()');
  await say(root, U.m1, 'two');
  assert.equal((await root("select 1 from public.notifications where member_id = $1 and kind = 'chat' and read_at is null", [U.m2])).length, 1);
}));

test('CM5 mute for a time: no notices while muted, only for the person who muted, and they return after unmute', () => withTx(async ({ root, as }) => {
  await fresh(root); await chan(root);
  await as(U.m2, 'select public.mute_channel($1, 60)', [CH]);
  await say(root, U.m1, 'hi');
  const n = await heard(root);
  assert.ok(!who(n).includes(U.m2), 'muted person hears nothing');
  assert.ok(who(n).includes(U.lead), 'others still do');
  await as(U.m2, 'select public.unmute_channel($1)', [CH]);
  await root('delete from public.notifications');
  await say(root, U.m1, 'again');
  assert.ok(who(await heard(root)).includes(U.m2));
}));

test('CM6 forever (blank minutes) mutes; an expired mute no longer does', () => withTx(async ({ root, as }) => {
  await fresh(root); await chan(root);
  await as(U.m2, 'select public.mute_channel($1, null)', [CH]);
  await as(U.lead, 'select public.mute_channel($1, 1)', [CH]);
  await root("update public.channel_mutes set muted_until = now() - interval '1 minute' where member_id = $1", [U.lead]);
  await say(root, U.m1, 'x');
  const w = who(await heard(root));
  assert.ok(!w.includes(U.m2), 'forever stays muted');
  assert.ok(w.includes(U.lead), 'an expired mute is over');
}));

test('CM7 a mention still reaches a muted person, once, as a mention (no extra chat notice)', () => withTx(async ({ root, as }) => {
  await fresh(root); await chan(root);
  await as(U.m2, 'select public.mute_channel($1, null)', [CH]);
  await say(root, U.m1, `hey <@${U.m2}>`);
  assert.equal((await heard(root, 'mention')).filter(r => r.member_id === U.m2).length, 1);
  assert.equal((await heard(root, 'chat')).filter(r => r.member_id === U.m2).length, 0);
  await fresh(root); await as(U.m2, 'select public.unmute_channel($1)', [CH]);
  await say(root, U.m1, `hey <@${U.m2}> again`);
  assert.equal((await heard(root, 'chat')).filter(r => r.member_id === U.m2).length, 0, 'a mentioned person gets the mention, not a second notice');
}));

test('CM8 who may mute what: only a channel you can see; only 1 minute to 1 year or forever; anonymous never; nobody reads or writes another person\'s mutes', () => withTx(async ({ root, as }) => {
  await chan(root);                                         // Group One channel
  await assert.rejects(as(U.m3, 'select public.mute_channel($1, 60)', [CH]), /not allowed/);     // Max is in Group Two
  await assert.rejects(as(U.pend, 'select public.mute_channel($1, 60)', [CH]));
  await assert.rejects(as(null, 'select public.mute_channel($1, 60)', [CH]));
  for (const bad of [0, -5, 525601]) await assert.rejects(as(U.m1, 'select public.mute_channel($1, $2)', [CH, bad]));
  await as(U.m1, 'select public.mute_channel($1, 525600)', [CH]);
  await as(U.m2, 'select public.mute_channel($1, 5)', [CH]);
  assert.deepEqual((await as(U.m1, 'select member_id from public.channel_mutes')).map(r => r.member_id), [U.m1]);
  await assert.rejects(as(U.m1, 'insert into public.channel_mutes (member_id, channel_id) values ($1, $2)', [U.m1, CH]));
  await assert.rejects(as(U.m1, 'update public.channel_mutes set muted_until = null'));
  await assert.rejects(as(U.m1, 'delete from public.channel_mutes'));
  await assert.rejects(as(null, 'select 1 from public.channel_mutes'));
  await as(U.m1, 'select public.unmute_channel($1)', [CH]);
  assert.equal((await root('select 1 from public.channel_mutes where member_id = $1', [U.m2])).length, 1, "someone else's mute is untouched");
}));

test('CM9 muting twice just changes the time (one row per person and channel)', () => withTx(async ({ root, as }) => {
  await chan(root);
  await as(U.m1, 'select public.mute_channel($1, 5)', [CH]); await as(U.m1, 'select public.mute_channel($1, null)', [CH]);
  const r = await root('select muted_until from public.channel_mutes where member_id = $1', [U.m1]);
  assert.equal(r.length, 1); assert.equal(r[0].muted_until, null);
}));

test('CM10 the new bell kind is accepted; a made-up kind is still refused', () => withTx(async ({ root }) => {
  await root("insert into public.notifications (member_id, kind, title, target) values ($1, 'chat', 'x', $2)", [U.m1, 'chan:' + U.admin]);
  await assert.rejects(root("insert into public.notifications (member_id, kind, title) values ($1, 'evil', 'x')", [U.m1]));
}));

test('CM11 the push sender is woken only when a notice was really written', () => withTx(async ({ root }) => {
  await fresh(root); await chan(root);
  const calls = async () => Number((await root("select count(*) n from net.http_request_queue"))[0].n);
  await root("insert into private.push_config (key, value) values ('url', 'https://example.invalid/push'), ('secret', 'x') on conflict (key) do update set value = excluded.value");
  await say(root, U.m1, 'one');                                   // writes notices -> wakes the sender
  const after1 = await calls();
  assert.ok(after1 >= 1);
  await say(root, U.m1, 'two');                                   // everyone already has an unread notice -> nothing to send
  assert.equal(await calls(), after1);
}));
