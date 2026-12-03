// Row 20 (Gap, 3 Dec 2026): the Getting-started checklist. One test per rule.
// Fixture (lib.js): admin; Lena Lead (group lead), Mo One, Mia Two, Max Three = active; Pat Pending = pending; Gus Gone = removed.
const test = require('node:test');
const { withTx, U, assert } = require('./lib.js');

const gs = async (as, who, target = null) => (await as(who, 'select public.getting_started($1::uuid) as g', [target]))[0].g;
const step = (g, k) => g.steps.find(s => s.step === k);
const general = async (root, name = 'general', group = null) => (await root(`insert into public.channels (name, group_id, created_by) values ($1, $2, $3) returning id`, [name, group, U.admin]))[0].id;

test('GS1 a new member sees five steps in order, all still to do, not finished', () => withTx(async ({ as }) => {
  const g = await gs(as, U.m1);
  assert.equal(g.eligible, true); assert.equal(g.finished, false);
  assert.deepEqual(g.steps.map(s => s.step), ['profile', 'hello', 'practice', 'file', 'phone']);
  assert.ok(g.steps.every(s => s.state === 'todo' && s.how === null));
}));

test('GS2 saving personal info ticks "profile" by itself; an empty profile row does not', () => withTx(async ({ as }) => {
  await as(U.m1, 'insert into public.member_profiles (member_id) values ($1)', [U.m1]);
  assert.equal(step(await gs(as, U.m1), 'profile').state, 'todo');
  await as(U.m1, "update public.member_profiles set nickname = 'Mo' where member_id = $1", [U.m1]);
  const s = step(await gs(as, U.m1), 'profile');
  assert.equal(s.state, 'done'); assert.equal(s.how, 'auto'); assert.ok(s.at);
}));

test('GS3 a message in the whole-lab #general ticks "hello"; the same words elsewhere do not', () => withTx(async ({ as, root }) => {
  const gen = await general(root), other = await general(root, 'random');
  await as(U.m1, "insert into public.messages (channel_id, author_id, body) values ($1, $2, 'hi')", [other, U.m1]);
  assert.equal(step(await gs(as, U.m1), 'hello').state, 'todo');
  await as(U.m1, "insert into public.messages (channel_id, author_id, body) values ($1, $2, 'hello everyone')", [gen, U.m1]);
  const s = step(await gs(as, U.m1), 'hello'); assert.equal(s.state, 'done'); assert.equal(s.how, 'auto');
  assert.equal(step(await gs(as, U.m2), 'hello').state, 'todo');   // someone else's hello is not mine
}));

test('GS3b a "general" inside a group does not count as the lab #general', () => withTx(async ({ as, root }) => {
  const g1 = await general(root, 'general', '00000000-0000-4000-b000-000000000001');
  await as(U.m1, "insert into public.messages (channel_id, author_id, body) values ($1, $2, 'hi')", [g1, U.m1]);
  assert.equal(step(await gs(as, U.m1), 'hello').state, 'todo');
}));

test('GS4 a registered phone ticks "phone" by itself', () => withTx(async ({ as }) => {
  await as(U.m1, "select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'p256dh-key-123456', 'authkey12345', 'test')");
  const s = step(await gs(as, U.m1), 'phone'); assert.equal(s.state, 'done'); assert.equal(s.how, 'auto');
}));

test('GS5 "I did it" ticks a step; the first record stays; practice keeps its text for the member only', () => withTx(async ({ as }) => {
  await as(U.m1, "select public.mark_getting_started('file', 'auto')");
  await as(U.m1, "select public.mark_getting_started('file', 'self')");      // second press changes nothing
  const f = step(await gs(as, U.m1), 'file'); assert.equal(f.state, 'done'); assert.equal(f.how, 'auto');
  await as(U.m1, "select public.mark_getting_started('practice', 'self', 'I am Mo and I study memory')");
  assert.equal(step(await gs(as, U.m1), 'practice').note, 'I am Mo and I study memory');
  assert.equal(step(await gs(as, U.admin, U.m1), 'practice').note, null);     // the admin sees the tick and the date, not the text
  assert.ok(step(await gs(as, U.admin, U.m1), 'practice').at);
}));

test('GS6 only the phone step can be skipped, and a skip shows as skipped to the admin', () => withTx(async ({ as, refused }) => {
  await refused(as(U.m1, "select public.mark_getting_started('hello', 'skipped')"));
  await as(U.m1, "select public.mark_getting_started('phone', 'skipped')");
  assert.equal(step(await gs(as, U.m1), 'phone').state, 'skipped');
  assert.equal(step(await gs(as, U.admin, U.m1), 'phone').state, 'skipped');
}));

test('GS7 finished only when every step is done or skipped', () => withTx(async ({ as }) => {
  for (const k of ['profile', 'hello', 'file']) await as(U.m1, `select public.mark_getting_started('${k}', 'self')`);
  await as(U.m1, "select public.mark_getting_started('practice', 'self', 'text')");
  assert.equal((await gs(as, U.m1)).finished, false);
  await as(U.m1, "select public.mark_getting_started('phone', 'skipped')");
  assert.equal((await gs(as, U.m1)).finished, true);
}));

test('GS8 bad input is refused: unknown step, unknown kind, empty or very long practice text', () => withTx(async ({ as, refused }) => {
  await refused(as(U.m1, "select public.mark_getting_started('nope', 'self')"));
  await refused(as(U.m1, "select public.mark_getting_started('file', 'magic')"));
  await refused(as(U.m1, "select public.mark_getting_started('practice', 'self', '   ')"));
  await refused(as(U.m1, "select public.mark_getting_started('practice', 'self', $1)", ['x'.repeat(501)]));
}));

test('GS9 a member cannot read or write another member\'s checklist; the admin can read anyone\'s', () => withTx(async ({ as, refused }) => {
  await as(U.m1, "select public.mark_getting_started('file', 'self')");
  await refused(as(U.m2, 'select public.getting_started($1::uuid)', [U.m1]));
  await refused(as(U.lead, 'select public.getting_started($1::uuid)', [U.m1]));     // a group lead is not an admin
  assert.equal(step(await gs(as, U.admin, U.m1), 'file').state, 'done');
  assert.equal((await as(U.m2, 'select 1 from public.onboarding_steps where member_id = $1', [U.m1])).length, 0);
  assert.equal((await as(U.admin, 'select 1 from public.onboarding_steps where member_id = $1', [U.m1])).length, 0);   // admins read progress through getting_started() only, never the table (the practice text stays private)
  await refused(as(U.m1, "insert into public.onboarding_steps (member_id, step, how) values ($1, 'hello', 'self')", [U.m1]));   // no direct writes
  await refused(as(U.m1, "update public.onboarding_steps set how = 'self' where member_id = $1", [U.m1]));
  await refused(as(U.m1, 'delete from public.onboarding_steps where member_id = $1', [U.m1]));
}));

test('GS10 the exempt member (Gap) and non-active people get no checklist', () => withTx(async ({ as, root, refused }) => {
  await root('insert into private.onboarding_exempt (member_id) values ($1)', [U.admin]);
  assert.equal((await gs(as, U.admin)).eligible, false);
  await as(U.admin, "select public.mark_getting_started('file', 'self')");     // harmless, records nothing
  assert.equal((await root('select 1 from public.onboarding_steps where member_id = $1', [U.admin])).length, 0);
  await refused(as(U.pend, 'select public.getting_started()'));
  await refused(as(U.gone, 'select public.getting_started()'));
  assert.equal((await gs(as, U.admin, U.pend)).eligible, false);              // a pending person is not eligible yet
}));

test('GS11 anonymous visitors get nothing and the private exempt list is unreadable', () => withTx(async ({ as, refused }) => {
  await refused(as(null, 'select public.getting_started()'));
  await refused(as(null, "select public.mark_getting_started('file', 'self')"));
  await refused(as(null, 'select * from public.onboarding_steps'));
  await refused(as(U.m1, 'select * from private.onboarding_exempt'));
}));

test('GS12 removing a member removes their checklist rows', () => withTx(async ({ as, root }) => {
  await as(U.m1, "select public.mark_getting_started('file', 'self')");
  await root('delete from public.members where id = $1', [U.m1]);
  assert.equal((await root('select 1 from public.onboarding_steps where member_id = $1', [U.m1])).length, 0);
}));

test('GS13 the practice sentence is unreadable to an admin even by a direct table query', () => withTx(async ({ as }) => {
  await as(U.m1, "select public.mark_getting_started('practice', 'self', 'my private sentence')");
  assert.equal((await as(U.admin, 'select note from public.onboarding_steps')).length, 0);
  assert.equal((await as(U.m1, 'select note from public.onboarding_steps'))[0].note, 'my private sentence');
}));

test('GS14 only the file step can be recorded as automatic; the other automatic ticks are computed, never claimed', () => withTx(async ({ as, refused }) => {
  for (const k of ['profile', 'hello', 'practice', 'phone']) await refused(as(U.m1, `select public.mark_getting_started('${k}', 'auto', 'x')`));
  await as(U.m1, "select public.mark_getting_started('file', 'auto')");
}));

test('GS15 forgetting a member (even keeping their submissions) clears checklist rows and the exemption', () => withTx(async ({ as, root }) => {
  await as(U.m1, "select public.mark_getting_started('practice', 'self', 'hello there')");
  await root('insert into private.onboarding_exempt (member_id) values ($1)', [U.m1]);
  await root('select * from private.forget_member($1, true)', [U.m1]);
  assert.equal((await root('select 1 from public.onboarding_steps where member_id = $1', [U.m1])).length, 0);
  assert.equal((await root('select 1 from private.onboarding_exempt where member_id = $1', [U.m1])).length, 0);
}));
