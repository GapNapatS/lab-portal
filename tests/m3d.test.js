// M3d access rules: your own "seen" list for the unseen-first News order (S). Setup in lib.js.
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');

const ann = async (as, uid = U.admin, group = null) => (await as(uid,
  "insert into public.announcements (title, body, group_id) values ('t', 'x', $1) returning *", [group]))[0];

test('S1 the admin\'s own views are recorded too (so Gap gets a seen / not seen split), and still only the admin reads the table', () => withTx(async ({ as }) => {
  const lab = await ann(as);
  await as(U.admin, 'select public.mark_seen($1::uuid[])', [[lab.id]]);
  await as(U.m1, 'select public.mark_seen($1::uuid[])', [[lab.id]]);
  const rows = await as(U.admin, 'select member_id from public.announcement_views where announcement_id = $1', [lab.id]);
  assert.deepEqual(rows.map(r => r.member_id).sort(), [U.admin, U.m1].sort());
  for (const u of [U.m1, U.lead]) assert.equal((await as(u, 'select 1 from public.announcement_views')).length, 0, u);
}));
test('S2 my_seen_ids() gives each person only their own seen posts', () => withTx(async ({ as }) => {
  const a = await ann(as), b = await ann(as), g1 = await ann(as, U.admin, G.g1);
  await as(U.m1, 'select public.mark_seen($1::uuid[])', [[a.id, g1.id]]);
  await as(U.m2, 'select public.mark_seen($1::uuid[])', [[b.id]]);
  const ids = async (u) => (await as(u, 'select * from public.my_seen_ids() as id')).map(r => r.id).sort();
  assert.deepEqual(await ids(U.m1), [a.id, g1.id].sort());
  assert.deepEqual(await ids(U.m2), [b.id]);
  assert.deepEqual(await ids(U.m3), []);          // sees nothing of anyone else's
  assert.deepEqual(await ids(U.admin), []);       // not even the admin's own list shows other people's
}));
test('S3 my_seen_ids() is for signed-in people only; a pending person gets nothing', () => withTx(async ({ as, refused }) => {
  const a = await ann(as);
  await as(U.m1, 'select public.mark_seen($1::uuid[])', [[a.id]]);
  await refused(as(null, 'select * from public.my_seen_ids()'));
  assert.equal((await as(U.pend, 'select * from public.my_seen_ids()')).length, 0);
}));

// ---------- Settings: profiles (PR). Gap, 2 Dec: each field has its own "who can see this" chooser, like Facebook. ----------
// Levels, narrow to wide: me < admins < groups < lab. Name ("what should we call you") is members.name and is shown to the lab.
const setProf = (as, u, fields, vis = {}) => as(u,
  `insert into public.member_profiles (member_id, first_name, last_name, nickname, phone, pronouns, about, vis)
   values ($1, $2, $3, $4, $5, $6, $7, $8)
   on conflict (member_id) do update set first_name = excluded.first_name, last_name = excluded.last_name, nickname = excluded.nickname,
     phone = excluded.phone, pronouns = excluded.pronouns, about = excluded.about, vis = excluded.vis returning *`,
  [u, fields.first_name || null, fields.last_name || null, fields.nickname || null, fields.phone || null, fields.pronouns || null, fields.about || null, JSON.stringify(vis)]);
const prof = async (as, viewer, target) => (await as(viewer, 'select public.profile_of($1) as p', [target]))[0].p;

test('PR1 a member writes only their own profile, and nobody else reads the table directly', () => withTx(async ({ as, refused }) => {
  await setProf(as, U.m1, { phone: '000-0000', first_name: 'Mo' });
  assert.equal((await as(U.m2, "update public.member_profiles set phone = 'x' where member_id = $1 returning 1", [U.m1])).length, 0);   // someone else's row: no match
  assert.equal((await as(U.m2, 'select 1 from public.member_profiles where member_id = $1', [U.m1])).length, 0);
  assert.equal((await as(U.admin, 'select 1 from public.member_profiles where member_id = $1', [U.m1])).length, 0);   // admin reads through profile_of only
  await refused(as(U.pend, "insert into public.member_profiles (member_id) values ($1)", [U.pend]));                    // pending: nothing
  await refused(as(U.m1, "insert into public.member_profiles (member_id) values ($1)", [U.m2]));                        // not for someone else
}));
test('PR2 profile_of gives each field only to those the owner chose: me < admins < groups < lab; default is private', () => withTx(async ({ as }) => {
  await setProf(as, U.m1, { first_name: 'Mo', last_name: 'One', nickname: 'Mo-Mo', phone: '000-0000', pronouns: 'they/them', about: 'hi' },
    { first_name: 'lab', last_name: 'groups', nickname: 'lab', phone: 'admins' });          // pronouns + about not set: private
  const keys = (p) => Object.keys(p).filter(k => !['photo_path'].includes(k)).sort();
  assert.deepEqual(keys(await prof(as, U.m1, U.m1)), ['about', 'first_name', 'last_name', 'nickname', 'phone', 'pronouns']);       // the owner sees all
  assert.deepEqual(keys(await prof(as, U.m2, U.m1)), ['first_name', 'last_name', 'nickname']);                                      // group-mate: lab + groups
  assert.deepEqual(keys(await prof(as, U.m3, U.m1)), ['first_name', 'nickname']);                                                   // other group: lab only
  assert.deepEqual(keys(await prof(as, U.admin, U.m1)), ['first_name', 'last_name', 'nickname', 'phone']);                          // admin: not pronouns/about (set to "me")
  assert.deepEqual(await prof(as, U.pend, U.m1), {});                                                                                 // pending sees nothing
}));
test('PR3 the owner may stay completely blank; a "me" field is hidden even from the admin; bad levels are refused', () => withTx(async ({ as, refused }) => {
  assert.deepEqual(await prof(as, U.admin, U.m2), {});                                                                                // no profile row at all
  await setProf(as, U.m2, { phone: '111' }, { phone: 'me' });
  assert.deepEqual(await prof(as, U.admin, U.m2), {});
  await refused(setProf(as, U.m2, { phone: '111' }, { phone: 'everybody' }));
  await refused(setProf(as, U.m2, { phone: '111' }, { password: 'lab' }));
}));
test('PR4 field lengths are capped', () => withTx(async ({ as, refused }) => {
  await refused(setProf(as, U.m1, { about: 'x'.repeat(301) }));
  await refused(setProf(as, U.m1, { nickname: 'x'.repeat(41) }));
  await refused(setProf(as, U.m1, { phone: 'x'.repeat(31) }));
}));
test('PR5 set_my_name changes only your own display name (1-80 chars); member_list shows it to the lab', () => withTx(async ({ as, refused }) => {
  await as(U.m1, "select public.set_my_name('  Momo  ')");
  assert.equal((await as(U.m2, 'select name from public.member_list() where id = $1', [U.m1]))[0].name, 'Momo');
  await refused(as(U.m1, "select public.set_my_name('   ')"));
  await refused(as(U.m1, 'select public.set_my_name($1)', ['x'.repeat(81)]));
  await refused(as(U.pend, "select public.set_my_name('Hacker')"));
  await refused(as(null, "select public.set_my_name('Anon')"));
  assert.equal((await as(U.admin, "select role, status from public.members where id = $1", [U.m1]))[0].role, 'member');      // nothing else changed
}));
test('PR6 profile photos: private bucket, images only, 300 KB, own folder; the lab (active members) can see them', () => withTx(async ({ as, root, refused }) => {
  const [b] = await root("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'");
  assert.equal(b.public, false); assert.equal(Number(b.file_size_limit), 307200); assert.deepEqual(b.allowed_mime_types, ['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  const put = (u, key) => as(u, "insert into storage.objects (bucket_id, name, owner_id) values ('avatars', $1, $2) returning name", [key, u]);
  await put(U.m1, `${U.m1}/me.jpg`);
  await refused(put(U.m2, `${U.m1}/hijack.jpg`));
  await refused(put(U.pend, `${U.pend}/p.jpg`));
  const see = async (u) => (await as(u, "select name from storage.objects where bucket_id = 'avatars' and name like '00000000-%'")).length;   // test people only: real profile photos exist live
  assert.equal(await see(U.m3), 1); assert.equal(await see(U.pend), 0);
}));

// ---------- Photos shown everywhere (Gap, 2 Dec: everyone can see profile pictures) ----------
test('PR7 avatar_paths() lists photos of active members for active members only', () => withTx(async ({ as, refused }) => {
  await as(U.m1, "insert into public.member_profiles (member_id, photo_path) values ($1, $2)", [U.m1, `${U.m1}/a.jpg`]);
  await as(U.m2, "insert into public.member_profiles (member_id, about) values ($1, 'no photo')", [U.m2]);
  const rows = await as(U.m3, 'select * from public.avatar_paths()');
  assert.deepEqual(rows.map(r => [r.member_id, r.photo_path]), [[U.m1, `${U.m1}/a.jpg`]]);
  assert.equal((await as(U.pend, 'select * from public.avatar_paths()')).length, 0);
  await refused(as(null, 'select * from public.avatar_paths()'));
}));

// ---------- Per-person view settings (Gap, 2 Dec: "next time I reopen this it needs to stay as columns") ----------
test('PR8 each person keeps their own view settings (prefs); nobody else reads them, profile_of never shows them', () => withTx(async ({ as }) => {
  await as(U.m1, `insert into public.member_profiles (member_id, prefs) values ($1, '{"fileView":"cols"}')
                  on conflict (member_id) do update set prefs = excluded.prefs`, [U.m1]);
  assert.equal((await as(U.m1, 'select prefs from public.member_profiles where member_id = $1', [U.m1]))[0].prefs.fileView, 'cols');
  assert.equal((await as(U.m2, 'select prefs from public.member_profiles where member_id = $1', [U.m1])).length, 0);
  assert.equal((await as(U.m1, "update public.member_profiles set prefs = '{\"fileView\":\"tree\"}' where member_id = $1 returning 1", [U.m1])).length, 1);
  const p = (await as(U.admin, 'select public.profile_of($1) as p', [U.m1]))[0].p;
  assert.equal(p.prefs, undefined);
}));
