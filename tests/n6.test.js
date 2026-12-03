// Channel descriptions (Gap, 3 Dec): admins and the lead of a channel's own group may set the description; nobody else. Runs on BETA by default.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const CH = '00000000-0000-4000-e000-0000000000d1', CH2 = '00000000-0000-4000-e000-0000000000d2';
const mk = async (root) => { await root("insert into public.channels (id, name, group_id, created_by) values ($1, 'ra', $2, $3), ($4, 'other', $5, $3)", [CH, G.g1, U.admin, CH2, G.g2]); };
const desc = async (root, id) => (await root('select description d from public.channels where id = $1', [id]))[0].d;

test('N6-1 the admin sets any channel description', () => withTx(async ({ as, root }) => {
  await mk(root); await as(U.admin, "select public.set_channel_description($1, 'For RAs')", [CH2]);
  assert.equal(await desc(root, CH2), 'For RAs');
}));
test('N6-2 the lead of the channel group sets it, but not another group\'s channel', () => withTx(async ({ as, root }) => {
  await mk(root); await as(U.lead, "select public.set_channel_description($1, 'Day to day RA questions')", [CH]);
  assert.equal(await desc(root, CH), 'Day to day RA questions');
  await assert.rejects(as(U.lead, "select public.set_channel_description($1, 'nope')", [CH2]));
}));
test('N6-3 an ordinary member cannot, and cannot edit the column directly either', () => withTx(async ({ as, root }) => {
  await mk(root);
  await assert.rejects(as(U.m1, "select public.set_channel_description($1, 'nope')", [CH]));
  await as(U.m1, "update public.channels set description = 'forged' where id = $1", [CH]).catch(() => {});
  assert.equal(await desc(root, CH), null);
}));
test('N6-4 the description is limited to 300 characters', () => withTx(async ({ as, root }) => {
  await mk(root); await assert.rejects(as(U.admin, 'select public.set_channel_description($1, $2)', [CH, 'x'.repeat(301)]));
}));
