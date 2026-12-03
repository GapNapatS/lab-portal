// Security pass 2, fix 4b (3 Dec 2026, Gap): a refused sign-in leaves a request the admin can Allow (14 days) or Dismiss.
// Refusal itself never changes. At most 50 new requests per rolling day in total (past that: refused, not logged). Requests vanish after 14 days.
const test = require('node:test');
const { withTx, U, assert } = require('./lib.js');
const hook = async (root, email, meta = {}) => (await root('select private.before_user_created($1::jsonb) as r', [JSON.stringify({ user: { email, user_metadata: meta } })]))[0].r;
const allowed = (r) => !r.error;
const list = async (as) => await as(U.admin, 'select * from public.admin_signup_requests()');

test('SR1 a refused verified Gmail is still refused, is logged once, and repeats only raise the counter', () => withTx(async ({ as, root }) => {
  const r = await hook(root, 'New.Person@gmail.com'); assert.equal(allowed(r), false); assert.equal(r.error.http_code, 403); assert.match(r.error.message, /invite-only/i);
  assert.equal(allowed(await hook(root, 'new.person@gmail.com')), false);
  const l = await list(as); assert.equal(l.length, 1); assert.equal(l[0].email, 'new.person@gmail.com'); assert.equal(Number(l[0].attempts), 2);
}));

test('SR2 Chula and allowlisted addresses are never logged; unverified, empty or malformed ones are refused but not logged', () => withTx(async ({ as, root }) => {
  await as(U.admin, "select public.allow_signup('ok@gmail.com')");
  for (const e of ['a@chula.ac.th', 'ok@gmail.com']) assert.ok(allowed(await hook(root, e)));
  assert.equal(allowed(await hook(root, 'unv@gmail.com', { email_verified: false })), false);
  for (const e of ['', 'not-an-email', 'a@b']) assert.equal(allowed(await hook(root, e)), false);
  assert.equal(allowed(await hook(root, 'x'.repeat(250) + '@gmail.com')), false);
  assert.equal((await list(as)).length, 0);
}));

test('SR3 the day cap: 50 new requests are logged, the 51st is refused and not logged, a known one still counts up', () => withTx(async ({ as, root }) => {
  await root('delete from private.signup_requests');   // live requests must not count toward the test's cap (rolled back)
  for (let i = 0; i < 50; i++) assert.equal(allowed(await hook(root, `bot${i}@gmail.com`)), false);
  assert.equal((await list(as)).length, 50);
  const r = await hook(root, 'late@gmail.com'); assert.equal(allowed(r), false); assert.match(r.error.message, /invite-only/i);
  assert.equal((await list(as)).length, 50);
  await hook(root, 'bot0@gmail.com');
  assert.equal(Number((await list(as)).find(x => x.email === 'bot0@gmail.com').attempts), 2);
  await root("update private.signup_requests set first_seen = now() - interval '25 hours' where email = 'bot1@gmail.com'");   // a day later there is room again
  await hook(root, 'late@gmail.com');
  assert.ok((await list(as)).some(x => x.email === 'late@gmail.com'));
}));

test('SR4 only the admin sees or acts on requests; nobody else can read the table', () => withTx(async ({ as, root, refused }) => {
  await hook(root, 'q@gmail.com');
  for (const u of [U.lead, U.m1, U.pend, null]) {
    await refused(as(u, 'select * from public.admin_signup_requests()'));
    await refused(as(u, "select public.dismiss_signup_request('q@gmail.com')"));
  }
  await refused(as(U.admin, 'select * from private.signup_requests'));
  await refused(as(null, "select private.log_signup_request('z@gmail.com')"));
  await refused(as(U.admin, "select private.log_signup_request('z@gmail.com')"));
}));

test('SR5 Allow removes the request and lets them in for 14 days; Dismiss hides it for good but keeps refusing them', () => withTx(async ({ as, root }) => {
  await hook(root, 'yes@gmail.com'); await hook(root, 'no@gmail.com');
  await as(U.admin, "select public.allow_signup('yes@gmail.com')");
  await as(U.admin, "select public.dismiss_signup_request('no@gmail.com')");
  assert.equal((await list(as)).length, 0);
  assert.ok(allowed(await hook(root, 'yes@gmail.com')));
  assert.equal(allowed(await hook(root, 'no@gmail.com')), false);
  assert.equal((await list(as)).length, 0);                                            // trying again does not bring a dismissed one back
}));

test('SR6 a request not seen for 14 days disappears from the list and is purged on the next refusal', () => withTx(async ({ as, root }) => {
  await hook(root, 'old@gmail.com');
  await root("update private.signup_requests set last_seen = now() - interval '15 days', first_seen = now() - interval '15 days'");
  assert.equal((await list(as)).length, 0);
  await hook(root, 'fresh@gmail.com');
  assert.equal((await root("select count(*)::int n from private.signup_requests"))[0].n, 1);
}));

test('SR7 the hook still works for the auth service (it may run the helper) and the helper is closed to everyone else', () => withTx(async ({ root }) => {
  const [r] = await root("select has_function_privilege('supabase_auth_admin','private.log_signup_request(text)','execute') a, has_function_privilege('authenticated','private.log_signup_request(text)','execute') b, has_function_privilege('anon','private.log_signup_request(text)','execute') c, has_function_privilege('authenticated','public.admin_signup_requests()','execute') d, has_function_privilege('anon','public.admin_signup_requests()','execute') e");
  assert.equal(r.a, true); assert.equal(r.b, false); assert.equal(r.c, false); assert.equal(r.d, true); assert.equal(r.e, false);
}));

test('SR8 everything the hook touches is reachable by the auth service: schema, allowlist read, helper, and the table stays closed to it', () => withTx(async ({ root }) => {
  const [r] = await root("select has_schema_privilege('supabase_auth_admin','private','usage') s, has_table_privilege('supabase_auth_admin','private.signup_allowlist','select') al, has_function_privilege('supabase_auth_admin','private.before_user_created(jsonb)','execute') h, has_function_privilege('supabase_auth_admin','private.log_signup_request(text)','execute') l, has_table_privilege('supabase_auth_admin','private.signup_requests','select') t, (select prosecdef from pg_proc where oid = 'private.log_signup_request(text)'::regprocedure) definer");
  assert.equal(r.s, true); assert.equal(r.al, true); assert.equal(r.h, true); assert.equal(r.l, true); assert.equal(r.definer, true);
  assert.equal(r.t, false);                                                              // the hook can only log through the helper, never read the list
}));
