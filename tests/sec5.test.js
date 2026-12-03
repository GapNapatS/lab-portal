// Security pass 2, fix 11 (3 Dec 2026): deletion on request and the retention clean-up. Run as the owner (scripts only); members cannot call them.
const test = require('node:test');
const { withTx, U, G, T, P, assert } = require('./lib.js');
const CH = '00000000-0000-4000-e000-0000000000b1';
const n = async (root, sql, p = []) => Number((await root(sql, p))[0].n);
const seed = async (root) => {
  await root("insert into public.channels (id, name, group_id, created_by) values ($1, 'one', $2, $3)", [CH, G.g1, U.admin]);
  await root("insert into public.messages (id, channel_id, author_id, body) values ('00000000-0000-4000-f000-000000000001', $1, $2, 'hello from mo')", [CH, U.m1]);
  await root("insert into public.message_reactions (message_id, member_id, emoji) values ('00000000-0000-4000-f000-000000000001', $1, '👍')", [U.m1]);
  await root("insert into public.channel_reads (channel_id, member_id) values ($1, $2)", [CH, U.m1]);
  await root("insert into public.member_profiles (member_id, first_name) values ($1, 'Mo')", [U.m1]);
  await root("insert into public.submissions (part_id, task_id, member_id, text) values ($1, $2, $3, 'my work')", [P.p1, T.t1, U.m1]);
  await root("insert into private.signup_requests (email) values ('m1@test.example')");
  await root("insert into private.signup_allowlist (email, expires_at) values ('private-mo@mail.example', now() + interval '5 days')");
  await root("update public.messages set file_path = 'x/y', file_name = 'y.pdf' where author_id = $1", [U.m1]);
};
const left = (root, id) => n(root, `select (select count(*) from public.message_reactions where member_id=$1) + (select count(*) from public.channel_reads where member_id=$1)
  + (select count(*) from public.member_profiles where member_id=$1) + (select count(*) from public.group_members where member_id=$1) as n`, [id]);

test('FG1 forget a member (submissions deleted too): profile, reactions, reads, memberships and the account are gone; their messages stay but have no author', () => withTx(async ({ root }) => {
  await seed(root);
  const r = await root('select * from private.forget_member($1, false)', [U.m1]);
  assert.ok(r.length >= 1);
  assert.equal(await left(root, U.m1), 0);
  assert.equal(await n(root, 'select count(*) n from public.members where id=$1', [U.m1]), 0);
  assert.equal(await n(root, 'select count(*) n from auth.users where id=$1', [U.m1]), 0);
  assert.equal(await n(root, 'select count(*) n from public.submissions where member_id=$1', [U.m1]), 0);
  assert.equal(await n(root, "select count(*) n from public.messages where body='hello from mo' and author_id is null"), 1);
  assert.equal(await n(root, 'select count(*) n from public.members where id=$1', [U.m2]), 1, 'others untouched');
  assert.equal(await n(root, "select count(*) n from private.signup_requests where email='m1@test.example'"), 0);
  assert.equal(await n(root, "select count(*) n from private.signup_allowlist where email='private-mo@mail.example'"), 0);
  assert.equal(await n(root, "select count(*) n from public.messages where body='hello from mo' and file_path is null"), 1, 'file link removed');
}));

test('FG2 forget with submissions kept: the person is scrubbed (name, emails, sign-in) but the submissions remain as records', () => withTx(async ({ root }) => {
  await seed(root);
  await root('select * from private.forget_member($1, true)', [U.m1]);
  assert.equal(await left(root, U.m1), 0);
  const m = (await root('select name, email, personal_email, status from public.members where id=$1', [U.m1]))[0];
  assert.equal(m.name, 'Former member'); assert.equal(m.personal_email, null); assert.equal(m.status, 'removed'); assert.ok(!/mo|test\.example/i.test(m.email.replace('removed.invalid', '')));
  assert.equal(await n(root, 'select count(*) n from auth.identities where user_id=$1', [U.m1]), 0);
  assert.equal(await n(root, 'select count(*) n from public.submissions where member_id=$1', [U.m1]), 1);
}));

test('FG3 members and anonymous callers cannot run forget_member or the retention clean-up', () => withTx(async ({ as }) => {
  const denied = /permission denied/;
  await assert.rejects(as(U.admin, 'select * from private.forget_member($1, false)', [U.m1]), denied);
  await assert.rejects(as(U.m1, 'select * from private.forget_member($1, false)', [U.m2]), denied);
  await assert.rejects(as(U.admin, 'select * from private.apply_retention(true)'), denied);
  await assert.rejects(as(null, 'select * from private.apply_retention(true)'), denied);
}));

test('RET1 retention: messages over 2 years, channel reads and announcement views over 1 year go; recent rows stay; the dry run changes nothing', () => withTx(async ({ root }) => {
  await seed(root);
  await root("insert into public.messages (channel_id, author_id, body, created_at) values ($1, $2, 'ancient', now() - interval '3 years')", [CH, U.m1]);
  await root("update public.channel_reads set last_read_at = now() - interval '2 years' where member_id = $1", [U.m1]);
  const dry = await root('select * from private.apply_retention(true)');
  assert.ok(dry.some(r => r.what === 'messages' && Number(r.n) === 1));
  assert.equal(await n(root, "select count(*) n from public.messages where body='ancient'"), 1, 'dry run deletes nothing');
  await root('select * from private.apply_retention(false)');
  assert.equal(await n(root, "select count(*) n from public.messages where body='ancient'"), 0);
  assert.equal(await n(root, "select count(*) n from public.messages where body='hello from mo'"), 1);
  assert.equal(await n(root, 'select count(*) n from public.channel_reads where member_id=$1', [U.m1]), 0);
}));

test('RET2 retention: submissions older than 5 years are deleted, newer stay', () => withTx(async ({ root }) => {
  await seed(root);
  await root("insert into public.submissions (part_id, task_id, member_id, text, submitted_at) values ($1, $2, $3, 'very old', now() - interval '6 years')", [P.p1, T.t1, U.m2]);
  await root('select * from private.apply_retention(false)');
  assert.equal(await n(root, "select count(*) n from public.submissions where text='very old'"), 0);
  assert.equal(await n(root, "select count(*) n from public.submissions where text='my work'"), 1);
}));

test('FG4 forget_member refuses an admin and an unknown id', () => withTx(async ({ root }) => {
  await root('savepoint a'); await assert.rejects(root('select * from private.forget_member($1, false)', [U.admin]), /admin/); await root('rollback to savepoint a');
  await assert.rejects(root("select * from private.forget_member('00000000-0000-4000-a000-0000000000ff', false)"), /no such member/);
}));

test('RET3 retention also clears announcement reads over 1 year, sign-in requests over 14 days and expired allowlist entries', () => withTx(async ({ root }) => {
  await root("insert into public.announcements (id, title, body, author_id) values ('00000000-0000-4000-f000-0000000000a1', 't', 'b', $1)", [U.admin]);
  await root("insert into public.announcement_reads (announcement_id, member_id, read_at) values ('00000000-0000-4000-f000-0000000000a1', $1, now() - interval '2 years')", [U.m1]);
  await root("insert into private.signup_requests (email, last_seen) values ('old@x.example', now() - interval '20 days'), ('new@x.example', now())");
  await root("insert into private.signup_allowlist (email, expires_at) values ('gone@x.example', now() - interval '1 day'), ('live@x.example', now() + interval '3 days')");
  const dry = await root('select * from private.apply_retention(true)'); for (const w of ['announcement reads', 'old sign-in requests', 'expired allowlist entries']) assert.ok(dry.some(r => r.what === w && Number(r.n) === 1), w);
  await root('select * from private.apply_retention(false)');
  assert.equal(await n(root, 'select count(*) n from public.announcement_reads where member_id=$1', [U.m1]), 0);
  assert.equal(await n(root, "select count(*) n from private.signup_requests where email in ('old@x.example','new@x.example')"), 1);
  assert.equal(await n(root, "select count(*) n from private.signup_allowlist where email in ('gone@x.example','live@x.example')"), 1);
}));
