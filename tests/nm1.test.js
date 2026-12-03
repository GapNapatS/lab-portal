// nm1 (Gap, 3 Dec 2026): @mentions in News notify the person named. Fixture (lib.js): Lena Lead + Mo One + Mia Two in Group One; Max Three in Group Two;
// Pat Pending (in Group One but pending) and Gus Gone (removed) must never be notified.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const tok = (id) => `<@${id}>`;
const post = (as, who, body, group = null, title = 'Lab meeting moved') =>
  as(who, 'insert into public.announcements (title, body, group_id) values ($1, $2, $3) returning id', [title, body, group]).then(r => r[0].id);
const mine = (as, who) => as(who, "select kind, title, target from public.notifications where kind = 'news_mention'");

test('NM1 a named member gets one bell entry: the headline only, aimed at the post', () => withTx(async ({ as }) => {
  const id = await post(as, U.admin, `Hello ${tok(U.m1)} please read`);
  const n = await mine(as, U.m1);
  assert.equal(n.length, 1); assert.equal(n[0].title, 'Lab meeting moved'); assert.equal(n[0].target, 'news:' + id);
  assert.equal((await mine(as, U.m2)).length, 0);   // someone not named hears nothing
}));

test('NM2 the author is never notified about their own post', () => withTx(async ({ as }) => {
  await post(as, U.admin, `Note to self ${tok(U.admin)}`);
  assert.equal((await mine(as, U.admin)).length, 0);
}));

test('NM3 a group post tells only people who can see that group', () => withTx(async ({ as }) => {
  await post(as, U.admin, `${tok(U.m1)} ${tok(U.m3)}`, G.g1);
  assert.equal((await mine(as, U.m1)).length, 1);
  assert.equal((await mine(as, U.m3)).length, 0);   // Max is in Group Two, not One
}));

test('NM4 pending and removed people are never notified', () => withTx(async ({ root, as }) => {
  await post(as, U.admin, `${tok(U.pend)} ${tok(U.gone)}`);
  assert.equal((await root("select 1 from public.notifications where kind = 'news_mention'")).length, 0);
}));

test('NM5 editing a post tells only the newly added person, never twice', () => withTx(async ({ as, root }) => {
  const id = await post(as, U.admin, `${tok(U.m1)}`);
  await as(U.admin, 'update public.announcements set body = $2 where id = $1', [id, `${tok(U.m1)} and ${tok(U.m2)}`]);
  await as(U.admin, 'update public.announcements set body = $2 where id = $1', [id, `${tok(U.m1)} and ${tok(U.m2)} again`]);
  assert.equal((await mine(as, U.m1)).length, 1);
  assert.equal((await mine(as, U.m2)).length, 1);
  assert.equal((await root("select 1 from public.notifications where kind = 'news_mention'")).length, 2);
}));

test('NM6 a group mention reaches that group; <@&admins> reaches the admin; a post with no mention notifies nobody', () => withTx(async ({ as, root }) => {
  await post(as, U.admin, `<@&${G.g1}> hello`, G.g1);
  assert.equal((await mine(as, U.m1)).length, 1); assert.equal((await mine(as, U.m2)).length, 1);
  assert.equal((await mine(as, U.m3)).length, 0);
  await post(as, U.admin, 'plain post, no names', null, 'Other');
  assert.equal((await root("select 1 from public.notifications where kind = 'news_mention' and title = 'Other'")).length, 0);
}));

test('NM7 the new bell kind and target type are accepted; a made-up target is still refused', () => withTx(async ({ root }) => {
  await root("insert into public.notifications (member_id, kind, title, target) values ($1, 'news_mention', 'x', $2)", [U.m1, 'news:' + U.admin]);
  await assert.rejects(root("insert into public.notifications (member_id, kind, title, target) values ($1, 'news_mention', 'x', 'evil:1')", [U.m1]));
}));

test('NM8 deleting a post removes its mention notices', () => withTx(async ({ as, root }) => {
  const id = await post(as, U.admin, `${tok(U.m1)}`);
  assert.equal((await mine(as, U.m1)).length, 1);
  await as(U.admin, 'delete from public.announcements where id = $1', [id]);
  assert.equal((await root("select 1 from public.notifications where kind = 'news_mention'")).length, 0);
}));

test('NM9 a group lead is limited to 10 posts an hour', () => withTx(async ({ as, refused }) => {
  for (let i = 0; i < 10; i++) await post(as, U.lead, 'x', G.g1, 'p' + i);
  await refused(post(as, U.lead, 'x', G.g1, 'p11'));
}));

test('NM10 a raw @everyone from a lead only reaches that lead\'s group; the helper cannot be called by members', () => withTx(async ({ as, root, refused }) => {
  await post(as, U.lead, '<@everyone> hi', G.g1);
  assert.equal((await mine(as, U.m1)).length, 1); assert.equal((await mine(as, U.m3)).length, 0);   // Max is in Group Two
  await refused(as(U.m1, 'select private.member_sees_group(null, $1::uuid)', [U.m1]));
}));
