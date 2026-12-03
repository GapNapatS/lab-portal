// Security pass 2, fix 4 (3 Dec 2026, Gap): invite-only sign-up. Any Chula address may sign in; anyone else (a personal Gmail) only with a
// short-lived entry the admin adds (14 days). The check runs inside Supabase Auth before an account exists, so strangers leave no trace.
const test = require('node:test');
const { withTx, U, assert } = require('./lib.js');
const hook = async (root, email, meta = {}) => (await root('select private.before_user_created($1::jsonb) as r', [JSON.stringify({ user: { email, user_metadata: meta } })]))[0].r;
const allowed = (r) => !r.error;

test('SU1 every Chula address is let in, including student.chula.ac.th, whatever the capitalisation', () => withTx(async ({ root }) => {
  for (const e of ['someone@chula.ac.th', 'napat.sr@chula.ac.th', 'Student.One@student.chula.ac.th', '6612345678@STUDENT.CHULA.AC.TH', 'a@psy.chula.ac.th'])
    assert.ok(allowed(await hook(root, e)), e);
}));

test('SU2 look-alike and other addresses are refused with a 403 and a message that says what to do', () => withTx(async ({ root }) => {
  for (const e of ['stranger@gmail.com', 'x@evilchula.ac.th', 'x@chula.ac.th.evil.com', 'x@notchula.ac.th', 'chula.ac.th@gmail.com', 'x@chula.ac.th@evil.com', '', '   ']) {
    const r = await hook(root, e); assert.equal(allowed(r), false, e); assert.equal(r.error.http_code, 403);
    assert.match(r.error.message, /invite-only/i);
  }
  assert.equal((await root("select private.before_user_created('{}'::jsonb) as r"))[0].r.error.http_code, 403);   // a payload with no user at all: denied, not crashed
}));

test('SU3 a personal Gmail gets in only with an unexpired allowlist entry; the entry is matched in lower case', () => withTx(async ({ as, root }) => {
  assert.equal(allowed(await hook(root, 'zaf@gmail.com')), false);
  await as(U.admin, "select public.allow_signup('  Zaf@Gmail.com ', 'Zafira')");
  assert.ok(allowed(await hook(root, 'zaf@gmail.com')));
  assert.ok(allowed(await hook(root, 'ZAF@gmail.com')));
  assert.equal(allowed(await hook(root, 'other@gmail.com')), false);
  await root("update private.signup_allowlist set expires_at = now() - interval '1 minute' where email = 'zaf@gmail.com'");
  assert.equal(allowed(await hook(root, 'zaf@gmail.com')), false);                      // expired
}));

test('SU4 an allowlisted address whose email Google reports as unverified is still refused', () => withTx(async ({ as, root }) => {
  await as(U.admin, "select public.allow_signup('v@gmail.com')");
  assert.equal(allowed(await hook(root, 'v@gmail.com', { email_verified: false })), false);
  assert.ok(allowed(await hook(root, 'v@gmail.com', { email_verified: true })));
}));

test('SU5 only the admin adds to the allowlist; nobody but the auth service can read it or run the hook', () => withTx(async ({ as, refused, root }) => {
  for (const u of [U.lead, U.m1, U.pend, null]) await refused(as(u, "select public.allow_signup('x@gmail.com')"));
  await refused(as(U.admin, 'select * from private.signup_allowlist'));                  // the schema is not reachable from the API roles
  await refused(as(null, "select private.before_user_created('{}'::jsonb)"));
  const [r] = await root("select has_function_privilege('supabase_auth_admin', 'private.before_user_created(jsonb)', 'execute') as auth, has_function_privilege('authenticated', 'private.before_user_created(jsonb)', 'execute') as authed, has_function_privilege('anon', 'private.before_user_created(jsonb)', 'execute') as anon");
  assert.equal(r.auth, true); assert.equal(r.authed, false); assert.equal(r.anon, false);
}));
