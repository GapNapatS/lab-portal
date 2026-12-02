// M5: channel names are unique within a group, not across the lab (Gap, 2 Dec 2026).
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const add = (root, name, g) => root('insert into public.channels (name, group_id, created_by) values ($1, $2, $3) returning id', [name, g, U.admin]);

test('CN1 two groups (or a group and the lab) can each have a channel with the same name', () => withTx(async ({ root }) => {
  await add(root, 'general', null);
  await add(root, 'general', G.g1);
  await add(root, 'general', G.g2);
}));

test('CN2 the same name twice in one place is still refused', () => withTx(async ({ root, refused }) => {
  await add(root, 'general', null);
  await refused(add(root, 'general', null));
}));

test('CN3 the same name twice in one group is refused', () => withTx(async ({ root, refused }) => {
  await add(root, 'chat', G.g1);
  await refused(add(root, 'chat', G.g1));
}));
