// M3 access rules: announcements (A), shared files library (F), channels + messages (C). Setup in lib.js.
// Fixture recap: admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, ids, assert } = require('./lib.js');

const CH = { lab: '00000000-0000-4000-e000-000000000001', g1: '00000000-0000-4000-e000-000000000002' };
async function channels(root) {
  await root("insert into public.channels (id, name, group_id, created_by) values ($1, 'general', null, $3), ($2, 'group-one', $4, $3)",
    [CH.lab, CH.g1, U.admin, G.g1]);
}
const post = (as, uid, ch, body = 'hello') => as(uid, 'insert into public.messages (channel_id, body) values ($1, $2) returning *', [ch, body]);
const obj = (as, uid, bucket, key) => as(uid, 'insert into storage.objects (bucket_id, name, owner_id) values ($1, $2, $3) returning name', [bucket, key, uid]);

// ---------- Announcements ----------
test('A1 admin posts to the whole lab; active members see it, pending/removed/anon do not', () => withTx(async ({ as }) => {
  const [a] = await as(U.admin, "insert into public.announcements (title, body) values ('Lab meeting', 'Friday 3 pm') returning id, author_id");
  assert.equal(a.author_id, U.admin);
  for (const u of [U.m1, U.m3, U.lead]) assert.equal((await as(u, 'select id from public.announcements')).length, 1, u);
  for (const u of [U.pend, U.gone, U.stranger]) assert.equal((await as(u, 'select id from public.announcements')).length, 0, u);
  assert.deepEqual(await as(null, 'select id from public.announcements').catch(() => []), []);
}));
test('A2 a lead posts only to their own group; plain members cannot post', () => withTx(async ({ as, refused }) => {
  await as(U.lead, "insert into public.announcements (title, body, group_id) values ('G1 note', 'x', $1)", [G.g1]);
  await refused(as(U.lead, "insert into public.announcements (title, body, group_id) values ('G2 note', 'x', $1)", [G.g2]));
  await refused(as(U.lead, "insert into public.announcements (title, body) values ('Everyone', 'x')"));
  await refused(as(U.m1, "insert into public.announcements (title, body, group_id) values ('Mine', 'x', $1)", [G.g1]));
}));
test('A3 a group announcement reaches that group (and the admin) only; author cannot be faked', () => withTx(async ({ as }) => {
  const [a] = await as(U.lead, "insert into public.announcements (title, body, group_id, author_id) values ('G1 only', 'x', $1, $2) returning author_id", [G.g1, U.admin]);
  assert.equal(a.author_id, U.lead);
  assert.equal((await as(U.m1, 'select id from public.announcements')).length, 1);
  assert.equal((await as(U.m3, 'select id from public.announcements')).length, 0);
  assert.equal((await as(U.admin, 'select id from public.announcements')).length, 1);
}));
test('A4 only the author or the admin can delete an announcement', () => withTx(async ({ as }) => {
  const [a] = await as(U.lead, "insert into public.announcements (title, body, group_id) values ('t', 'x', $1) returning id", [G.g1]);
  assert.equal((await as(U.m1, 'delete from public.announcements where id = $1 returning id', [a.id])).length, 0);
  assert.equal((await as(U.admin, 'delete from public.announcements where id = $1 returning id', [a.id])).length, 1);
}));

// ---------- Shared files library ----------
test('F1 library entries: admin for anyone, lead for own group, member never; visibility by group', () => withTx(async ({ as, refused }) => {
  await as(U.admin, "insert into public.library_files (title, file_path, file_name) values ('Lab handbook', 'lab/h.pdf', 'h.pdf')");
  await as(U.lead, "insert into public.library_files (title, file_path, file_name, group_id) values ('G1 notes', $2, 'n.pdf', $1)", [G.g1, G.g1 + '/n.pdf']);
  await refused(as(U.lead, "insert into public.library_files (title, file_path, file_name, group_id) values ('x', $2, 'n.pdf', $1)", [G.g2, G.g2 + '/n.pdf']));
  await refused(as(U.lead, "insert into public.library_files (title, file_path, file_name) values ('x', 'lab/x.pdf', 'x.pdf')"));
  await refused(as(U.m1, "insert into public.library_files (title, file_path, file_name, group_id) values ('x', $2, 'x.pdf', $1)", [G.g1, G.g1 + '/x.pdf']));
  assert.equal((await as(U.m1, 'select id from public.library_files')).length, 2);
  assert.equal((await as(U.m3, 'select id from public.library_files')).length, 1);
  assert.equal((await as(U.pend, 'select id from public.library_files')).length, 0);
}));
test('F2 library file path must match the entry\'s group', () => withTx(async ({ as, refused }) => {
  await as(U.admin, "insert into public.library_files (title, file_path, file_name, group_id) values ('ok', $2, 'x.pdf', $1)", [G.g1, G.g1 + '/x.pdf']);
  await refused(as(U.admin, "insert into public.library_files (title, file_path, file_name, group_id) values ('x', 'lab/x.pdf', 'x.pdf', $1)", [G.g1]));
}));
test('F3 library storage: lead uploads to own group folder only; reading follows group', () => withTx(async ({ as, refused }) => {
  await obj(as, U.admin, 'library', 'lab/a.pdf');
  await obj(as, U.lead, 'library', `${G.g1}/b.pdf`);
  await refused(obj(as, U.lead, 'library', `${G.g2}/c.pdf`));
  await refused(obj(as, U.lead, 'library', 'lab/c.pdf'));
  await refused(obj(as, U.m1, 'library', `${G.g1}/c.pdf`));
  const mine = new Set(['lab/a.pdf', `${G.g1}/b.pdf`]);   // live uploads (Gap's) must not change the count
  const see = async (u) => (await as(u, "select name from storage.objects where bucket_id = 'library'")).map(r => r.name).filter(n => mine.has(n)).sort();
  assert.deepEqual(await see(U.m1), [`${G.g1}/b.pdf`, 'lab/a.pdf'].sort());
  assert.deepEqual(await see(U.m3), ['lab/a.pdf']);
  assert.deepEqual(await see(U.pend), []);
}));

// ---------- Channels and messages ----------
test('C1 only admins create channels', () => withTx(async ({ as, refused }) => {
  await as(U.admin, "insert into public.channels (name, group_id) values ('ra-chat', $1)", [G.g1]);
  await refused(as(U.lead, "insert into public.channels (name, group_id) values ('mine', $1)", [G.g1]));
  await refused(as(U.m1, "insert into public.channels (name) values ('mine')"));
}));
test('C2 a group channel: its members read and post; other groups cannot; admin reads all', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  await post(as, U.m1, CH.g1, 'hi group');
  assert.equal((await as(U.m2, 'select id from public.messages where channel_id = $1', [CH.g1])).length, 1);
  assert.equal((await as(U.m3, 'select id from public.messages where channel_id = $1', [CH.g1])).length, 0);
  assert.deepEqual(ids(await as(U.m3, 'select id from public.channels')), [CH.lab]);
  await refused(post(as, U.m3, CH.g1));
  assert.equal((await as(U.admin, 'select id from public.messages')).length, 1);
}));
test('C3 the whole-lab channel: every active member; pending and removed cannot read or post', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  await post(as, U.m3, CH.lab);
  assert.equal((await as(U.m1, 'select id from public.messages')).length, 1);
  assert.equal((await as(U.pend, 'select id from public.messages')).length, 0);
  await refused(post(as, U.pend, CH.lab));
  await refused(post(as, U.gone, CH.lab));
}));
test('C4 author and time are set by the server; only the author edits (M3b, see D3); author or admin deletes', () => withTx(async ({ as, root }) => {
  await channels(root);
  const [m] = await as(U.m1, "insert into public.messages (channel_id, body, author_id, created_at) values ($1, 'x', $2, '2000-01-01') returning *", [CH.lab, U.m2]);
  assert.equal(m.author_id, U.m1); assert.ok(Math.abs(new Date(m.created_at) - Date.now()) < 120000);
  assert.equal((await as(U.m2, "update public.messages set body = 'edited' where id = $1 returning id", [m.id]).catch(() => [])).length, 0);
  assert.equal((await as(U.m2, 'delete from public.messages where id = $1 returning id', [m.id])).length, 0);
  assert.equal((await as(U.m1, 'delete from public.messages where id = $1 returning id', [m.id])).length, 1);
}));
test('C5 chat files: upload only into your own folder of a channel you can see; reading follows the channel', () => withTx(async ({ as, root, refused }) => {
  await channels(root);
  await obj(as, U.m1, 'chat', `${CH.g1}/${U.m1}/a.png`);
  await refused(obj(as, U.m1, 'chat', `${CH.g1}/${U.m2}/a.png`));
  await refused(obj(as, U.m3, 'chat', `${CH.g1}/${U.m3}/a.png`));
  assert.equal((await as(U.m2, "select name from storage.objects where bucket_id = 'chat'")).length, 1);
  assert.equal((await as(U.m3, "select name from storage.objects where bucket_id = 'chat'")).length, 0);
  await refused(as(U.m1, "insert into public.messages (channel_id, file_path, file_name) values ($1, $2, 'a.png')", [CH.g1, `${CH.g1}/${U.m2}/a.png`]));
}));
test('C6 messages are published for live updates; buckets private with a 20 MB cap', () => withTx(async ({ root }) => {
  const r = await root("select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'");
  assert.equal(r.length, 1);
  const b = await root("select id, public, file_size_limit from storage.buckets where id in ('library', 'chat') order by id");
  assert.deepEqual(b.map(x => [x.id, x.public, Number(x.file_size_limit)]), [['chat', false, 20971520], ['library', false, 20971520]]);
}));
test('N1 active members can look up every active member\'s name (names only); pending get nothing', () => withTx(async ({ as, refused }) => {
  const r = await as(U.m3, 'select * from public.member_names()');
  assert.deepEqual(Object.keys(r[0]).sort(), ['id', 'name']);
  const fx = new Set(Object.values(U));   // ignore real accounts already in the live database
  assert.deepEqual(ids(r.filter(x => fx.has(x.id))), [U.admin, U.lead, U.m1, U.m2, U.m3].sort());
  assert.deepEqual(await as(U.pend, 'select * from public.member_names()'), []);
}));
