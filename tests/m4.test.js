// M4 access rules: chat @everyone and signature requests (Gap, 2 Dec 2026).
// Fixture recap (lib.js): admin; Group One = lead (lead), m1, m2 (+ pending, removed); Group Two = m3.
const test = require('node:test');
const { withTx, U, G, assert } = require('./lib.js');
const CH = { lab: '00000000-0000-4000-e000-000000000001', g1: '00000000-0000-4000-e000-000000000002' };
const chans = (root) => root("insert into public.channels (id, name, group_id, created_by) values ($1, 'general', null, $3), ($2, 'group-one', $4, $3)", [CH.lab, CH.g1, U.admin, G.g1]);
const say = (as, u, ch, body) => as(u, 'insert into public.messages (channel_id, body) values ($1, $2) returning *', [ch, body]);

test('EV1 only an admin can write @everyone, and it cannot be slipped in by editing', () => withTx(async ({ as, root, refused }) => {
  await chans(root);
  await refused(say(as, U.m1, CH.lab, 'hey <@everyone> look'));
  const m = (await say(as, U.m1, CH.lab, 'plain'))[0];
  await refused(as(U.m1, "update public.messages set body = 'now <@everyone>' where id = $1", [m.id]));
  await say(as, U.admin, CH.lab, 'meeting at 3 <@everyone>');
}));

test('EV2 @everyone counts as a mention for everyone who can see the channel, and nobody else', () => withTx(async ({ as, root }) => {
  await chans(root);
  await say(as, U.admin, CH.g1, 'group news <@everyone>');
  const un = async (u) => Object.fromEntries((await as(u, 'select * from public.channel_unread()')).map(r => [r.channel_id, [Number(r.unread), Number(r.mentions)]]));
  assert.deepEqual((await un(U.m1))[CH.g1], [1, 1]);
  assert.equal((await un(U.m3))[CH.g1], undefined);   // Group Two cannot see the channel
}));

const req = (as, u, extra = {}) => as(u, "insert into public.signature_requests (title, file_path, file_name) values ($1, $2, 'form.pdf') returning *",
  [extra.title || 'Leave form', extra.path || `${u}/r1/original.pdf`]);

test('SG1 a member can ask for a signature for herself only, and only as pending', () => withTx(async ({ as, refused }) => {
  const r = (await req(as, U.m1))[0];
  assert.equal(r.status, 'pending'); assert.equal(r.requester_id, U.m1);
  await refused(req(as, U.m1, { path: `${U.m2}/r1/original.pdf` }));
  await refused(as(U.m1, "insert into public.signature_requests (title, file_path, file_name, status) values ('x', $1, 'f.pdf', 'signed')", [`${U.m1}/r2/a.pdf`]));
  await refused(as(U.m1, "insert into public.signature_requests (requester_id, title, file_path, file_name) values ($1, 'x', $2, 'f.pdf')", [U.m2, `${U.m2}/r3/a.pdf`]));
  await refused(req(as, U.pend));
}));

test('SG2 only the requester and the admin see a request; leads and other members do not', () => withTx(async ({ as }) => {
  const r = (await req(as, U.m1))[0];
  const sees = async (u) => (await as(u, 'select 1 from public.signature_requests where id = $1', [r.id])).length === 1;
  assert.ok(await sees(U.m1)); assert.ok(await sees(U.admin));
  assert.ok(!(await sees(U.m2))); assert.ok(!(await sees(U.lead))); assert.ok(!(await sees(U.m3)));
}));

test('SG3 only the admin can sign or decline; a member cannot edit her own request', () => withTx(async ({ as, refused }) => {
  const r = (await req(as, U.m1))[0];
  assert.equal((await as(U.m1, "update public.signature_requests set status = 'signed', signed_path = $2 where id = $1 returning 1", [r.id, `${U.m1}/r1/signed.pdf`])).length, 0);
  assert.equal((await as(U.lead, "update public.signature_requests set status = 'declined' where id = $1 returning 1", [r.id])).length, 0);
  await refused(as(U.admin, "update public.signature_requests set status = 'signed', signed_path = null where id = $1", [r.id]));
  await refused(as(U.admin, "update public.signature_requests set status = 'signed', signed_path = $2 where id = $1", [r.id, `${U.m2}/r1/signed.pdf`]));
  await as(U.admin, "update public.signature_requests set status = 'signed', signed_path = $2, signed_name = 'form-signed.pdf', signed_at = now() where id = $1", [r.id, `${U.m1}/r1/signed.pdf`]);
  assert.equal((await as(U.m1, 'select status from public.signature_requests where id = $1', [r.id]))[0].status, 'signed');
}));

test('SG4 a member can withdraw her own request unless it is signed, and nobody else\'s', () => withTx(async ({ as }) => {
  const a = (await req(as, U.m1))[0], b = (await req(as, U.m2))[0];
  assert.equal((await as(U.m1, 'delete from public.signature_requests where id = $1 returning 1', [b.id])).length, 0);
  assert.equal((await as(U.m1, 'delete from public.signature_requests where id = $1 returning 1', [a.id])).length, 1);
  const c = (await req(as, U.m1, { path: `${U.m1}/r9/original.pdf` }))[0];
  await as(U.admin, "update public.signature_requests set status = 'declined', reply = 'not mine to sign' where id = $1", [c.id]);
  assert.equal((await as(U.m1, 'delete from public.signature_requests where id = $1 returning 1', [c.id])).length, 1);
  const d = (await req(as, U.m1, { path: `${U.m1}/r8/original.pdf` }))[0];
  await as(U.admin, "update public.signature_requests set status = 'signed', signed_path = $2 where id = $1", [d.id, `${U.m1}/r8/signed.pdf`]);
  assert.equal((await as(U.m1, 'delete from public.signature_requests where id = $1 returning 1', [d.id])).length, 0);
}));

test('SG5 signature files: a member uploads into her own folder only; the admin reads all and writes the signed copy back', () => withTx(async ({ as, refused }) => {
  const key = `${U.m1}/r1/original.pdf`;
  await as(U.m1, "insert into storage.objects (bucket_id, name, owner_id) values ('signatures', $1, $2)", [key, U.m1]);
  await refused(as(U.m1, "insert into storage.objects (bucket_id, name, owner_id) values ('signatures', $1, $2)", [`${U.m2}/r1/x.pdf`, U.m1]));
  await refused(as(U.m1, "insert into storage.objects (bucket_id, name, owner_id) values ('signatures', 'admin/signature.png', $1)", [U.m1]));
  const see = async (u, k) => (await as(u, "select 1 from storage.objects where bucket_id = 'signatures' and name = $1", [k])).length === 1;
  assert.ok(await see(U.m1, key)); assert.ok(await see(U.admin, key));
  assert.ok(!(await see(U.m2, key))); assert.ok(!(await see(U.lead, key)));
  await as(U.admin, "insert into storage.objects (bucket_id, name, owner_id) values ('signatures', $1, $2)", [`${U.m1}/r1/signed.pdf`, U.admin]);
  assert.ok(await see(U.m1, `${U.m1}/r1/signed.pdf`));
}));

test('SG6 the admin\'s own signature image is readable by the admin alone', () => withTx(async ({ as }) => {
  await as(U.admin, "insert into storage.objects (bucket_id, name, owner_id) values ('signatures', 'admin/signature.png', $1) on conflict do nothing", [U.admin]);
  const see = async (u) => (await as(u, "select 1 from storage.objects where bucket_id = 'signatures' and name = 'admin/signature.png'")).length === 1;
  assert.ok(await see(U.admin));
  for (const u of [U.m1, U.lead, U.m3]) assert.ok(!(await see(u)));
}));
