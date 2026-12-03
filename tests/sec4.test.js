// Security pass 2, fixes 7 and 8 (3 Dec 2026): private Realtime policies, storage limits, flood limits.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const CH = '00000000-0000-4000-e000-0000000000a1', CH2 = '00000000-0000-4000-e000-0000000000a2';
const chans = (root) => root("insert into public.channels (id, name, group_id, created_by) values ($1, 'one', $3, $4), ($2, 'two', $5, $4)", [CH, CH2, G.g1, U.admin, G.g2]);
const rtRow = (root, topic, ext) => root("insert into realtime.messages (topic, extension, payload, event, private) values ($1, $2, '{}', 'x', true)", [topic, ext]);
// can this user read a row on this topic? (realtime.topic() reads the setting 'realtime.topic')
const canRead = async (as, u, topic) => (await as(u, "select set_config('realtime.topic', $1, true) as t; ", [topic]).then(async () => as(u, 'select count(*)::int n from realtime.messages'))) [0].n > 0;

test('RT1 presence topic: active members only; a pending or removed member sees nothing', () => withTx(async ({ as, root }) => {
  await rtRow(root, 'lab-online', 'presence');
  const see = async (u) => (await as(u, "select set_config('realtime.topic','lab-online',false); select 1", []).catch(() => null), (await as(u, "with s as (select set_config('realtime.topic','lab-online',true)) select count(*)::int n from realtime.messages, s"))[0].n);
  assert.equal(await see(U.m1), 1);
  assert.equal(await see(U.pend), 0); assert.equal(await see(U.gone), 0);
}));

test('RT2 typing topic: only people who can see that channel', () => withTx(async ({ as, root }) => {
  await chans(root); await rtRow(root, 'typing:' + CH, 'broadcast');
  const see = async (u, topic) => (await as(u, "with s as (select set_config('realtime.topic',$1,true)) select count(*)::int n from realtime.messages, s", [topic]))[0].n;
  assert.equal(await see(U.m1, 'typing:' + CH), 1);          // Group One member
  assert.equal(await see(U.m3, 'typing:' + CH), 0);          // Group Two member
  assert.equal(await see(U.pend, 'typing:' + CH), 0);
  assert.equal(await see(U.m1, 'typing:not-a-uuid'), 0);
  assert.equal(await see(U.m1, 'some-other-topic'), 0);
}));

test('RT3 an anonymous caller reads nothing from realtime.messages', () => withTx(async ({ as, root }) => {
  await rtRow(root, 'lab-online', 'presence');
  assert.equal((await as(null, "with s as (select set_config('realtime.topic','lab-online',true)) select count(*)::int n from realtime.messages, s").catch(() => [{ n: 0 }]))[0].n, 0);
}));

test('LM1 flood limit: the 21st message in a minute is refused for a member, admins are exempt', () => withTx(async ({ as, root }) => {
  await chans(root);
  for (let i = 0; i < 20; i++) await as(U.m1, 'insert into public.messages (channel_id, body) values ($1, $2)', [CH, 'm' + i]);
  await assert.rejects(as(U.m1, 'insert into public.messages (channel_id, body) values ($1, $2)', [CH, 'one too many']), /Slow down/);
  await as(U.m2, 'insert into public.messages (channel_id, body) values ($1, $2)', [CH, 'someone else is fine']);
  for (let i = 0; i < 25; i++) await as(U.admin, 'insert into public.messages (channel_id, body) values ($1, $2)', [CH, 'a' + i]);
}));

test('LM2 storage quota: a member over 100 MB cannot add a file, an admin still can, a small member can', () => withTx(async ({ as, root }) => {
  await chans(root);
  const key = (u, n) => `${CH}/${u}/${n}`, ins = (u, n) => as(u, "insert into storage.objects (bucket_id, name, owner_id) values ('chat', $1, $2)", [key(u, n), u]);
  await ins(U.m1, 'before');                                   // control: a valid key is accepted while under quota
  await root("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('chat', 'big/one', $1, '{\"size\": 105000000}')", [U.m1]);
  await assert.rejects(ins(U.m1, 'after'), /row-level security/);
  await ins(U.admin, 'x'); await ins(U.m2, 'x');
}));

test('LM3 storage_bytes: a member may ask about themselves only (others read as 0); the lab total is allowed', () => withTx(async ({ as, root }) => {
  await root("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('chat', 'a/1', $1, '{\"size\": 1000}')", [U.m1]);
  assert.equal(Number((await as(U.m1, 'select public.storage_bytes($1) b', [U.m1]))[0].b), 1000);
  assert.equal(Number((await as(U.m2, 'select public.storage_bytes($1) b', [U.m1]))[0].b), 0);
  assert.ok(Number((await as(U.m2, 'select public.storage_bytes(null) b'))[0].b) >= 1000);
  await assert.rejects(as(null, 'select public.storage_bytes(null)'));
}));

test('LM4 chat files: the uploader and an admin can delete one, another member cannot', () => withTx(async ({ as, root }) => {
  await root("set local storage.allow_delete_query = 'true'");   // Storage blocks hand-written deletes unless this is set; the policy still applies
  await chans(root); const k1 = `${CH}/${U.m1}/k1`, k2 = `${CH}/${U.m1}/k2`;
  await root("insert into storage.objects (bucket_id, name, owner_id) values ('chat', $2, $1), ('chat', $3, $1)", [U.m1, k1, k2]);
  const del = (u, n) => as(u, "delete from storage.objects where bucket_id='chat' and name=$1 returning 1", [n]);
  assert.equal((await del(U.m2, k1)).length, 0);
  assert.equal((await del(U.m1, k1)).length, 1);
  assert.equal((await del(U.admin, k2)).length, 1);
}));

test('LM5 bucket rules: image buckets allow real images only (no SVG), signatures only PDF and PNG, emoji at most 256 KB', () => withTx(async ({ root }) => {
  const b = Object.fromEntries((await root("select id, allowed_mime_types a, file_size_limit l from storage.buckets")).map(r => [r.id, r]));
  for (const id of ['news', 'avatars', 'emoji']) { assert.ok(b[id].a.includes('image/png')); assert.ok(!b[id].a.includes('image/svg+xml')); assert.ok(!b[id].a.includes('image/*')); }
  assert.deepEqual([...b.signatures.a].sort(), ['application/pdf', 'image/png']);
  assert.ok(Number(b.emoji.l) <= 262144);
}));

test('LM6 the rate function cannot be called by hand', () => withTx(async ({ as }) => {
  await assert.rejects(as(U.m1, 'select public.rate_guard()'));
}));

test('LM7 back-dating cannot dodge the flood limit: created_at is set by the server', () => withTx(async ({ as, root }) => {
  await chans(root);
  const m = (await root("insert into public.messages (channel_id, author_id, body) values ($1, $2, 'x') returning id", [CH, U.m2]))[0].id;
  for (let i = 0; i < 10; i++) await as(U.m1, "insert into public.feedback_items (group_id, author_id, kind, body, created_at) values ($1, $2, 'bug', $3, '2000-01-01')", [G.g1, U.m1, 'b' + i]);
  await assert.rejects(as(U.m1, "insert into public.feedback_items (group_id, author_id, kind, body, created_at) values ($1, $2, 'bug', 'one too many', '2000-01-01')", [G.g1, U.m1]), /Slow down/);
  const row = (await root("select created_at > now() - interval '1 minute' as fresh from public.feedback_items where author_id = $1 limit 1", [U.m1]))[0];
  assert.equal(row.fresh, true);
}));

test('LM8 storage_bytes answers nothing to pending or removed accounts', () => withTx(async ({ as, root }) => {
  await root("insert into storage.objects (bucket_id, name, owner_id, metadata) values ('chat', 'a/1', $1, '{\"size\": 1000}')", [U.m1]);
  assert.equal(Number((await as(U.pend, 'select public.storage_bytes(null) b'))[0].b), 0);
  assert.equal(Number((await as(U.gone, 'select public.storage_bytes(null) b'))[0].b), 0);
}));
