// One-off: give an account that has signed in at least once an active admin member row.
// Usage: node scripts/make_admin.js <email> "<display name>"
const { Client } = require('../tests/node_modules/pg');
const [email, name] = process.argv.slice(2);
if (!email || !name || !process.env.SUPABASE_DB_PASSWORD) { console.error('usage: node scripts/make_admin.js <email> "<name>" (secrets loaded)'); process.exit(1); }
(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows: [u] } = await c.query('select id, email from auth.users where lower(email) = lower($1)', [email]);
  if (!u) { console.error('That account has not signed in to the site yet.'); process.exit(1); }
  await c.query(`insert into public.members (id, email, name, role, status, decided_at) values ($1, lower($2), $3, 'admin', 'active', now())
    on conflict (id) do update set role = 'admin', status = 'active', decided_at = now()`, [u.id, u.email, name]);
  console.log('admin:', u.email); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
