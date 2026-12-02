// M5b: bugs and suggestions list. Group One = lead, m1, m2; Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const add = (as, u, g = G.g1, extra = '') => as(u, `insert into public.feedback_items (group_id, body ${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, 'broken thing' ${extra ? ', ' + extra.split('=')[1] : ''}) returning *`, [g]);

test('FB1 a group member adds an item as herself, open; outsiders and wrong groups cannot', () => withTx(async ({ as, refused }) => {
  const r = (await add(as, U.m1))[0];
  assert.equal(r.status, 'open'); assert.equal(r.author_id, U.m1);
  await refused(add(as, U.m3));                 // not in Group One
  await refused(add(as, U.pend));
  await refused(as(U.m1, "insert into public.feedback_items (group_id, body, author_id) values ($1, 'x', $2)", [G.g1, U.m2]));
  await refused(as(U.m1, "insert into public.feedback_items (group_id, body, status, resolution) values ($1, 'x', 'done', 'fixed')", [G.g1]));
}));

test('FB2 the group and the admin see items; other groups do not', () => withTx(async ({ as }) => {
  const r = (await add(as, U.m1))[0];
  const sees = async (u) => (await as(u, 'select 1 from public.feedback_items where id = $1', [r.id])).length === 1;
  assert.ok(await sees(U.m1)); assert.ok(await sees(U.m2)); assert.ok(await sees(U.admin));
  assert.ok(!(await sees(U.m3)));
}));

test('FB3 only the admin can tick an item, and a tick needs a note; nobody else can edit', () => withTx(async ({ as, refused }) => {
  const r = (await add(as, U.m1))[0];
  assert.equal((await as(U.m1, "update public.feedback_items set status = 'done', resolution = 'me' where id = $1 returning 1", [r.id])).length, 0);
  assert.equal((await as(U.m2, "update public.feedback_items set body = 'edited' where id = $1 returning 1", [r.id])).length, 0);
  await refused(as(U.admin, "update public.feedback_items set status = 'done' where id = $1", [r.id]));
  await as(U.admin, "update public.feedback_items set status = 'done', resolution = 'Fixed in m5', resolved_at = now() where id = $1", [r.id]);
  assert.equal((await as(U.m1, 'select status from public.feedback_items where id = $1', [r.id]))[0].status, 'done');
}));

test('FB4 the author (or admin) can delete an open item; nobody else, and not a done one by the author', () => withTx(async ({ as }) => {
  const a = (await add(as, U.m1))[0], b = (await add(as, U.m1))[0];
  assert.equal((await as(U.m2, 'delete from public.feedback_items where id = $1 returning 1', [a.id])).length, 0);
  assert.equal((await as(U.m1, 'delete from public.feedback_items where id = $1 returning 1', [a.id])).length, 1);
  await as(U.admin, "update public.feedback_items set status = 'done', resolution = 'ok' where id = $1", [b.id]);
  assert.equal((await as(U.m1, 'delete from public.feedback_items where id = $1 returning 1', [b.id])).length, 0);
  assert.equal((await as(U.admin, 'delete from public.feedback_items where id = $1 returning 1', [b.id])).length, 1);
}));
