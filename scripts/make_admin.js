// One-off: give an account that has signed in at least once an active admin member row.
// Usage: node scripts/make_admin.js <email> "<display name>"   (beta by default; LAB_TARGET=prod for the real portal)
const { Client } = require('../tests/node_modules/pg');
const T = require('./target.js');
const [email, name] = process.argv.slice(2);
if (!email || !name || !T.password) { console.error('usage: node scripts/make_admin.js <email> "<name>" (secrets loaded)'); process.exit(1); }
(async () => {
  const c = new Client({ host: T.host, port: 5432, database: 'postgres',
    user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') });
  await c.connect();
  const { rows: [u] } = await c.query('select id, email from auth.users where lower(email) = lower($1)', [email]);
  if (!u) { console.error('That account has not signed in to the site yet.'); process.exit(1); }
  await c.query(`insert into public.members (id, email, name, role, status, decided_at) values ($1, lower($2), $3, 'admin', 'active', now())
    on conflict (id) do update set role = 'admin', status = 'active', decided_at = now()`, [u.id, u.email, name]);
  console.log('admin on ' + T.name + ':', u.email); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
