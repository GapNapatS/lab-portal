// M3c access rules: Facebook-style news with photos (P) and editing your own post (E).
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');

const ann = async (as, uid = U.admin, group = null) => (await as(uid,
  "insert into public.announcements (title, body, group_id) values ('t', 'x', $1) returning *", [group]))[0];
const obj = (as, uid, key) => as(uid, "insert into storage.objects (bucket_id, name, owner_id) values ('news', $1, $2) returning name", [key, uid]);
const seeObjs = async (as, u) => (await as(u, "select name from storage.objects where bucket_id = 'news'")).map(r => r.name).sort();

// ---------- Photos in posts ----------
test('P1 news photos bucket: private, images only, 10 MB cap', () => withTx(async ({ root }) => {
  const [b] = await root("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'news'");
  assert.equal(b.public, false); assert.equal(Number(b.file_size_limit), 10485760);
  assert.deepEqual(b.allowed_mime_types, ['image/*']);
}));
test('P2 only the post\'s author uploads photos into it (folder = post id)', () => withTx(async ({ as, refused }) => {
  const lab = await ann(as), g1 = await ann(as, U.lead, G.g1);
  await obj(as, U.admin, `${lab.id}/1.jpg`);
  await obj(as, U.lead, `${g1.id}/1.jpg`);
  await refused(obj(as, U.lead, `${lab.id}/2.jpg`));        // someone else's post
  await refused(obj(as, U.admin, `${g1.id}/2.jpg`));        // even the admin: only the author adds photos
  await refused(obj(as, U.m1, `${g1.id}/3.jpg`));           // member
  await refused(obj(as, U.admin, 'not-a-post/1.jpg'));      // folder must be a post
}));
test('P3 reading photos follows the post: group posts only to that group; pending sees nothing', () => withTx(async ({ as }) => {
  const lab = await ann(as), g1 = await ann(as, U.admin, G.g1);
  await obj(as, U.admin, `${lab.id}/a.jpg`); await obj(as, U.admin, `${g1.id}/b.jpg`);
  assert.deepEqual(await seeObjs(as, U.m1), [`${g1.id}/b.jpg`, `${lab.id}/a.jpg`].sort());
  assert.deepEqual(await seeObjs(as, U.m3), [`${lab.id}/a.jpg`]);
  assert.deepEqual(await seeObjs(as, U.pend), []);
  assert.deepEqual(await seeObjs(as, U.gone), []);
}));
test('P4 photo list: author adds rows to own post only, readers follow the post, rows go with the post', () => withTx(async ({ as, root, refused }) => {
  const g1 = await ann(as, U.admin, G.g1);
  await as(U.admin, 'insert into public.announcement_photos (announcement_id, path, position) values ($1, $2, 1), ($1, $3, 2)', [g1.id, `${g1.id}/1.jpg`, `${g1.id}/2.jpg`]);
  await refused(as(U.lead, 'insert into public.announcement_photos (announcement_id, path, position) values ($1, $2, 3)', [g1.id, `${g1.id}/3.jpg`]));
  await refused(as(U.admin, 'insert into public.announcement_photos (announcement_id, path, position) values ($1, $2, 3)', [g1.id, 'elsewhere/3.jpg']));  // path must sit in the post's folder
  assert.equal((await as(U.m1, 'select 1 from public.announcement_photos')).length, 2);
  assert.equal((await as(U.m3, 'select 1 from public.announcement_photos')).length, 0);
  await as(U.admin, 'delete from public.announcements where id = $1', [g1.id]);
  assert.equal((await root('select 1 from public.announcement_photos')).length, 0);
}));
test('P5 deleting photo files: the author or the admin, nobody else', () => withTx(async ({ as, root }) => {
  await root("select set_config('storage.allow_delete_query', 'true', true)");   // the Storage API sets this; the policy is what is tested
  const g1 = await ann(as, U.lead, G.g1);
  await obj(as, U.lead, `${g1.id}/1.jpg`); await obj(as, U.lead, `${g1.id}/2.jpg`);
  assert.equal((await as(U.m1, "delete from storage.objects where bucket_id = 'news' returning 1")).length, 0);
  assert.equal((await as(U.lead, "delete from storage.objects where bucket_id = 'news' and name = $1 returning 1", [`${g1.id}/1.jpg`])).length, 1);
  assert.equal((await as(U.admin, "delete from storage.objects where bucket_id = 'news' returning 1")).length, 1);
}));

// ---------- Editing your own post ----------
test('E1 only the author edits a post; it gets an edited time; cannot move it to a group they cannot post to', () => withTx(async ({ as, refused }) => {
  const a = await ann(as, U.lead, G.g1);
  const [e] = await as(U.lead, "update public.announcements set title = 'new', body = 'y' where id = $1 returning *", [a.id]);
  assert.equal(e.title, 'new'); assert.ok(e.edited_at);
  assert.equal((await as(U.admin, "update public.announcements set title = 'x' where id = $1 returning 1", [a.id])).length, 0);
  assert.equal((await as(U.m1, "update public.announcements set title = 'x' where id = $1 returning 1", [a.id])).length, 0);
  await refused(as(U.lead, 'update public.announcements set group_id = $2 where id = $1', [a.id, G.g2]));
  await refused(as(U.lead, 'update public.announcements set group_id = null where id = $1', [a.id]));
  await refused(as(U.lead, 'update public.announcements set author_id = $2 where id = $1', [a.id, U.m1]));
  await refused(as(U.lead, 'update public.announcements set ai_written = true where id = $1', [a.id]));  // the AI label is set only when posting
}));
