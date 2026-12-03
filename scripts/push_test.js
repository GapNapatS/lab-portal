// Row 15b: send ONE test notification to the admin of the chosen database (BETA unless LAB_TARGET=prod), so the phone path can be tried by hand.
//   node scripts/push_test.js            -> bell entry "You were mentioned in chat / Test from Claude" + a push if the admin's phone is subscribed (and not in quiet hours)
const { Client } = require('../tests/node_modules/pg'); const T = require('./target.js');
(async () => {
  const c = new Client({ host: T.host, port: 5432, database: 'postgres', user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') }); await c.connect();
  const a = (await c.query("select id, name from public.members where role = 'admin' and status = 'active' order by created_at limit 1")).rows[0];
  const subs = (await c.query('select count(*)::int n from public.push_subscriptions where member_id = $1', [a.id])).rows[0].n;
  await c.query("select private.notify(array[$1::uuid], 'mention', 'Test from Claude', null, 'test:' || extract(epoch from now())::text)", [a.id]);
  await new Promise(r => setTimeout(r, 5000));
  const n = (await c.query("select push_state from public.notifications where member_id = $1 and title = 'Test from Claude' order by created_at desc limit 1", [a.id])).rows[0];
  console.log(`[${T.name}] ${a.name}: phones subscribed = ${subs}; result = ${n.push_state}` + ({ sent: ' (push sent)', no_subscription: ' (no phone enabled yet: bell only)', pending: ' (held: quiet hours)' }[n.push_state] || ''));
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
