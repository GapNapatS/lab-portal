// Row 15b: who has ever turned phone notifications on (so Gap can ask students later). Prints name + first date; BETA unless LAB_TARGET=prod. Read-only.
const { Client } = require('../tests/node_modules/pg'); const T = require('./target.js');
(async () => {
  const c = new Client({ host: T.host, port: 5432, database: 'postgres', user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') }); await c.connect();
  const r = (await c.query(`select coalesce(m.name, '(removed)') as name, to_char(l.first_enabled_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as since,
      exists (select 1 from public.push_subscriptions s where s.member_id = l.member_id) as on_now
    from private.push_enabled_log l left join public.members m on m.id = l.member_id order by l.first_enabled_at`)).rows;
  const all = (await c.query("select count(*)::int n from public.members where status = 'active'")).rows[0].n;
  console.log(`[${T.name}] ever enabled: ${r.length} of ${all} active members`); for (const x of r) console.log(`  ${x.name} since ${x.since}${x.on_now ? '' : '  (off now)'}`);
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
