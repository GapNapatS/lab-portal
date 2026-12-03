// Row 20: who does NOT get the Getting-started checklist (Gap, who built the portal). Run once per database.
// Usage: node scripts/setup_onboarding.js <email> [<email> …]      (beta by default; LAB_TARGET=prod for the real portal)
// The list lives in private.onboarding_exempt, which members can never read or write.
const { Client } = require('../tests/node_modules/pg');
const T = require('./target.js');
const emails = process.argv.slice(2);
if (!emails.length || !T.password) { console.error('usage: node scripts/setup_onboarding.js <email> [<email> …] (secrets loaded)'); process.exit(1); }
(async () => {
  const c = new Client({ host: T.host, port: 5432, database: 'postgres', user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') });
  await c.connect();
  for (const e of emails) {
    const { rows: [m] } = await c.query('select id from public.members where lower(email) = lower($1)', [e]);
    if (!m) { console.log('not a member on ' + T.name + ': ' + e); continue; }
    await c.query('insert into private.onboarding_exempt (member_id) values ($1) on conflict do nothing', [m.id]);
    console.log('exempt on ' + T.name + ': ' + e);
  }
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
