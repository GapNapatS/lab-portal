// M7: Files trash with restore. Fixture recap (lib.js): admin; Group One = lead, m1, m2; Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');

const file = async (as, gid = G.g1) => (await as(U.admin, "insert into public.library_files (title, file_path, file_name, group_id) values ('t', coalesce($1::uuid::text, 'lab') || '/1.pdf', '1.pdf', $1::uuid) returning *", [gid]))[0];
const folder = async (as, gid = G.g1) => (await as(U.admin, "insert into public.library_folders (name, group_id) values ('f', $1) returning *", [gid]))[0];

test('TR1 a lead trashes and restores a file in their own drive; the database records who and when', () => withTx(async ({ as }) => {
  const f = await file(as);
  const [t] = await as(U.lead, 'update public.library_files set deleted_at = $2 where id = $1 returning deleted_at, deleted_by', [f.id, '2001-01-01']);
  assert.equal(t.deleted_by, U.lead);
  assert.ok(Date.now() - new Date(t.deleted_at) < 60e3, 'the stamp is now(), whatever the app sent');
  const [r] = await as(U.lead, 'update public.library_files set deleted_at = null where id = $1 returning deleted_at, deleted_by', [f.id]);
  assert.equal(r.deleted_at, null); assert.equal(r.deleted_by, null);
}));
test('TR2 members and other groups\' leads cannot trash (the update touches no row)', () => withTx(async ({ as }) => {
  const f = await file(as);
  assert.equal((await as(U.m1, 'update public.library_files set deleted_at = now() where id = $1 returning id', [f.id])).length, 0);
  assert.equal((await as(U.m3, 'update public.library_files set deleted_at = now() where id = $1 returning id', [f.id])).length, 0);
  assert.equal((await as(U.admin, 'update public.library_files set deleted_at = now() where id = $1 returning id', [f.id])).length, 1);
}));
test('TR3 folders work the same, and editing something else cannot forge the trash record', () => withTx(async ({ as }) => {
  const d = await folder(as);
  const [t] = await as(U.lead, 'update public.library_folders set deleted_at = now() where id = $1 returning deleted_by', [d.id]);
  assert.equal(t.deleted_by, U.lead);
  const [e] = await as(U.admin, 'update public.library_folders set name = $2, deleted_by = $3 where id = $1 returning deleted_by', [d.id, 'renamed', U.m1]);
  assert.equal(e.deleted_by, U.lead, 'deleted_by only changes together with deleted_at');
}));
test('TR4 trashed rows stay readable to those who could see them (the app hides them), and still purge by the old delete rule', () => withTx(async ({ as }) => {
  const f = await file(as);
  await as(U.admin, 'update public.library_files set deleted_at = now() where id = $1', [f.id]);
  assert.equal((await as(U.m1, 'select 1 from public.library_files where id = $1', [f.id])).length, 1);
  assert.equal((await as(U.admin, 'delete from public.library_files where id = $1 returning id', [f.id])).length, 1);
}));
