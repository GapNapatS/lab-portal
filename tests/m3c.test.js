// M3c access rules: Facebook-style news with photos (P) and editing your own post (E).
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, T, P, assert } = require('./lib.js');

const ann = async (as, uid = U.admin, group = null) => (await as(uid,
  "insert into public.announcements (title, body, group_id) values ('t', 'x', $1) returning *", [group]))[0];
const obj = (as, uid, key) => as(uid, "insert into storage.objects (bucket_id, name, owner_id) values ('news', $1, $2) returning name", [key, uid]);
const seeObjs = async (as, u) => (await as(u, "select name from storage.objects where bucket_id = 'news'")).map(r => r.name).sort();

// ---------- Photos in posts ----------
test('P1 news photos bucket: private, images only, 10 MB cap', () => withTx(async ({ root }) => {
  const [b] = await root("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'news'");
  assert.equal(b.public, false); assert.equal(Number(b.file_size_limit), 10485760);
  assert.deepEqual(b.allowed_mime_types, ['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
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

// ---------- People = Discord member list + roles ----------
test('R1 groups are coloured roles: a new group gets a palette colour; colours must be #rrggbb; only the admin recolours', () => withTx(async ({ as, refused }) => {
  const [g] = await as(U.admin, "insert into public.groups (name) values ('Role X') returning color");
  assert.match(g.color, /^#[0-9a-f]{6}$/i);
  const [h] = await as(U.admin, "insert into public.groups (name, color) values ('Role Y', '#ed4245') returning color");
  assert.equal(h.color, '#ed4245');
  await refused(as(U.admin, "update public.groups set color = 'red' where id = $1", [G.g1]));
  assert.equal((await as(U.lead, "update public.groups set color = '#000000' where id = $1 returning 1", [G.g1])).length, 0);
  assert.equal((await as(U.admin, "update public.groups set color = '#3ba55d', name = 'Group Uno' where id = $1 returning 1", [G.g1])).length, 1);
}));
test('R2 member list: every active member sees every active member with admin flag and group roles (lead too); names only, no emails', () => withTx(async ({ as }) => {
  const rows = await as(U.m3, 'select * from public.member_list()');   // m3 is in Group Two only, yet sees Group One people and roles
  assert.deepEqual(Object.keys(rows[0]).sort(), ['groups', 'id', 'is_admin', 'name']);
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.ok(by[U.admin].is_admin); assert.ok(by[U.lead]); assert.ok(!by[U.pend]); assert.ok(!by[U.gone]);
  assert.deepEqual(by[U.lead].groups, [{ group_id: G.g1, is_lead: true }]);
  assert.deepEqual(by[U.m3].groups, [{ group_id: G.g2, is_lead: false }]);
  assert.equal((await as(U.pend, 'select * from public.member_list()')).length, 0);
  assert.equal((await as(U.gone, 'select * from public.member_list()')).length, 0);
}));
test('R3 Admin role: the admin gives and takes it; the last admin can never lose it (no lock-out)', () => withTx(async ({ as, root, refused }) => {
  // live admins (Gap) would make the fixture admin "not the last": set them aside inside this rolled-back transaction
  await root("update public.members set role = 'member' where role = 'admin' and id <> all($1)", [Object.values(U)]);
  assert.equal((await as(U.admin, "update public.members set role = 'admin' where id = $1 returning 1", [U.m1])).length, 1);
  assert.equal((await as(U.m1, "update public.members set role = 'member' where id = $1 returning 1", [U.admin])).length, 1);  // two admins: fine
  await refused(as(U.m1, "update public.members set role = 'member' where id = $1", [U.m1]));                                  // now the last one
  await refused(as(U.m1, "update public.members set status = 'removed' where id = $1", [U.m1]));
}));

// ---------- Invited people: on the list before they register, linked when they join ----------
const invite = async (as, uid, name) => (await as(uid, "insert into public.members (name, status) values ($1, 'invited') returning id, email, role, status", [name]))[0];
test('I1 the admin can put a person on the list by name only (status invited, no account); nobody else can', () => withTx(async ({ as, refused }) => {
  const p = await invite(as, U.admin, 'Ivy Invited');
  assert.equal(p.status, 'invited'); assert.equal(p.email, null); assert.equal(p.role, 'member');
  await refused(as(U.lead, "insert into public.members (name, status) values ('X', 'invited')"));
  await refused(as(U.admin, "insert into public.members (name, status, role) values ('Y', 'invited', 'admin')"));   // invited are members only
  await refused(as(U.admin, "insert into public.members (name, status) values ('Z', 'active')"));                    // active needs a real account
}));
test('I2 invited people can be given tasks and appear in the who-submitted grid; they are not in the member list', () => withTx(async ({ as, root }) => {
  const p = await invite(as, U.admin, 'Ivy Invited');
  await as(U.admin, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [T.t1, p.id]);
  const grid = await as(U.admin, 'select member_name, part_title, status from public.who_submitted() where member_id = $1 and task_id = $2 order by part_title', [p.id, T.t1]);
  assert.deepEqual(grid.map(r => r.part_title + ':' + r.status), ['Part 1:missing', 'Part 2:pending']);
  assert.ok((await as(U.admin, 'select status from public.admin_roster() where id = $1', [p.id]))[0].status === 'invited');
  assert.equal((await as(U.m1, 'select 1 from public.member_list() where id = $1', [p.id])).length, 0);
  // the admin records work that came in by email for them
  await as(U.admin, "insert into public.submissions (part_id, member_id, text) values ($1, $2, 'received by email')", [P.p1, p.id]);
  assert.equal((await as(U.admin, 'select status from public.who_submitted() where member_id = $1 and part_id = $2', [p.id, P.p1]))[0].status, 'late');
}));
test('I3 linking: the admin joins an invited name to a real join request; groups, tasks and work move over; the name row goes', () => withTx(async ({ as, root, refused }) => {
  const p = await invite(as, U.admin, 'Ivy Invited');
  await as(U.admin, 'insert into public.group_members (group_id, member_id, is_lead) values ($1, $2, false)', [G.g2, p.id]);
  await as(U.admin, 'insert into public.task_members (task_id, member_id) values ($1, $2)', [T.t4, p.id]);
  await as(U.admin, "insert into public.submissions (part_id, member_id, text) values ($1, $2, 'by email')", [P.p5, p.id]);
  await refused(as(U.lead, 'select public.link_member($1, $2)', [p.id, U.pend]));
  await refused(as(U.admin, 'select public.link_member($1, $2)', [U.m1, U.pend]));     // only an invited row can be linked
  await as(U.admin, 'select public.link_member($1, $2)', [p.id, U.pend]);
  const [m] = await root('select status, name from public.members where id = $1', [U.pend]);
  assert.equal(m.status, 'active');
  assert.equal((await root('select 1 from public.members where id = $1', [p.id])).length, 0);
  assert.deepEqual((await root('select group_id from public.group_members where member_id = $1', [U.pend])).map(r => r.group_id).sort(), [G.g1, G.g2].sort());
  assert.equal((await root('select 1 from public.task_members where member_id = $1 and task_id = $2', [U.pend, T.t4])).length, 1);
  assert.equal((await root('select 1 from public.submissions where member_id = $1', [U.pend])).length, 1);
}));
test('R4 role order: groups have a position the admin sets (Discord drag-to-reorder); others cannot; new groups go last', () => withTx(async ({ as }) => {
  const [a] = await as(U.admin, "insert into public.groups (name) values ('Zed') returning position");
  const [{ max }] = await as(U.admin, 'select max(position) from public.groups');
  assert.equal(a.position, max);
  assert.equal((await as(U.admin, 'update public.groups set position = 0 where id = $1 returning 1', [G.g2])).length, 1);
  assert.equal((await as(U.lead, 'update public.groups set position = 0 where id = $1 returning 1', [G.g1])).length, 0);
}));

// ---------- Files like Google Drive: folders (drives = whole lab + each group), moving, renaming ----------
const folder = async (as, uid, name, group = null, parent = null) => (await as(uid,
  'insert into public.library_folders (name, group_id, parent_id) values ($1, $2, $3) returning *', [name, group, parent]))[0];
const libFile = async (as, uid, group = null, folderId = null, key = 'lab/f.pdf') => (await as(uid,
  "insert into public.library_files (title, file_path, file_name, group_id, folder_id) values ('F', $1, 'f.pdf', $2, $3) returning *", [key, group, folderId]))[0];
test('D1 folders: admin anywhere, a lead only in their group, members never; a sub-folder stays in its parent\'s drive', () => withTx(async ({ as, refused }) => {
  const lab = await folder(as, U.admin, 'Papers');
  const g1 = await folder(as, U.lead, 'Coding', G.g1);
  await refused(folder(as, U.lead, 'X', G.g2));
  await refused(folder(as, U.lead, 'X', null));
  await refused(folder(as, U.m1, 'X', G.g1));
  const sub = await folder(as, U.admin, 'Sub', G.g1, lab.id);        // asks for Group One but the parent is in Whole lab
  assert.equal(sub.group_id, null);                                   // the drive comes from the parent
  await refused(folder(as, U.lead, 'Sub2', G.g1, lab.id));            // a lead cannot add into a Whole-lab folder
  assert.ok(await folder(as, U.lead, 'Sub3', G.g1, g1.id));
}));
test('D2 reading folders follows the drive: group folders only to that group (and the admin)', () => withTx(async ({ as }) => {
  await folder(as, U.admin, 'Lab'); await folder(as, U.admin, 'G1', G.g1);
  const names = async (u) => (await as(u, 'select name from public.library_folders order by name')).map(r => r.name);
  assert.deepEqual(await names(U.m1), ['G1', 'Lab']);
  assert.deepEqual(await names(U.m3), ['Lab']);
  assert.deepEqual(await names(U.pend), []);
}));
test('D3 files sit in a folder of their own drive; admin and the group\'s lead rename and move them inside it; members cannot', () => withTx(async ({ as, refused }) => {
  const a = await folder(as, U.admin, 'A', G.g1), b = await folder(as, U.admin, 'B', G.g1), lab = await folder(as, U.admin, 'Lab');
  await refused(libFile(as, U.admin, G.g1, lab.id, `${G.g1}/x.pdf`));            // folder in another drive
  const f = await libFile(as, U.lead, G.g1, a.id, `${G.g1}/f.pdf`);
  assert.equal((await as(U.lead, "update public.library_files set folder_id = $2, title = 'Renamed' where id = $1 returning 1", [f.id, b.id])).length, 1);
  assert.equal((await as(U.m1, "update public.library_files set title = 'x' where id = $1 returning 1", [f.id])).length, 0);
  await refused(as(U.admin, 'update public.library_files set folder_id = $2 where id = $1', [f.id, lab.id]));   // across drives: no
  await refused(as(U.admin, 'update public.library_files set group_id = null where id = $1', [f.id]));
  assert.equal((await as(U.lead, "update public.library_folders set name = 'A2', parent_id = $2 where id = $1 returning 1", [a.id, b.id])).length, 1);
  await refused(as(U.lead, 'update public.library_folders set parent_id = $1 where id = $2', [a.id, b.id]));   // a folder inside its own child: no loops
}));
test('D4 a folder with files or sub-folders cannot be deleted; an empty one can', () => withTx(async ({ as, refused }) => {
  const a = await folder(as, U.admin, 'A', G.g1), sub = await folder(as, U.admin, 'S', G.g1, a.id), b = await folder(as, U.admin, 'B', G.g1);
  await libFile(as, U.admin, G.g1, b.id, `${G.g1}/f.pdf`);
  await refused(as(U.admin, 'delete from public.library_folders where id = $1', [a.id]));
  await refused(as(U.admin, 'delete from public.library_folders where id = $1', [b.id]));
  assert.equal((await as(U.m1, 'delete from public.library_folders where id = $1 returning 1', [sub.id])).length, 0);
  assert.equal((await as(U.lead, 'delete from public.library_folders where id = $1 returning 1', [sub.id])).length, 1);
}));

// ---------- Chat sidebar sections (Gap 2 Dec: Lab / Courses / Projects); who sees a channel is still its group ----------
test('K1 channels carry a sidebar section; only the admin sets it; a member never sees channels of groups they are not in', () => withTx(async ({ as, refused }) => {
  const [c] = await as(U.admin, "insert into public.channels (name, group_id, category) values ('How to AI', $1, 'Courses') returning category, name", [G.g2]);
  assert.equal(c.category, 'Courses'); assert.equal(c.name, 'How to AI');                     // capitals kept
  const [d] = await as(U.admin, "insert into public.channels (name, group_id) values ('General', null) returning category");
  assert.equal(d.category, 'Lab');                                                             // default section
  assert.equal((await as(U.lead, "update public.channels set category = 'Projects' returning 1")).length, 0);
  await refused(as(U.admin, "insert into public.channels (name, category) values ('x', $1)", ['y'.repeat(41)]));
  assert.deepEqual((await as(U.m1, "select name from public.channels where name in ('How to AI', 'General')")).map(r => r.name), ['General']);
}));
