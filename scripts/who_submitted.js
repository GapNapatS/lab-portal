// Prints the who-submitted grid from the live database, seen as the admin (B15: Claude's check).
// Usage: load ~/.lab-portal/secrets.env, then: node scripts/who_submitted.js [--missing] [--json]
const { Client } = require('../tests/node_modules/pg');
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th';
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('load ~/.lab-portal/secrets.env first'); process.exit(1); }
(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('begin read only');
    const { rows: [a] } = await c.query('select id from public.members where lower(email) = lower($1)', [ADMIN_EMAIL]);
    if (!a) throw new Error('admin not found: ' + ADMIN_EMAIL);
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: a.id, role: 'authenticated' })]);
    let { rows } = await c.query('select * from public.who_submitted()');
    if (process.argv.includes('--missing')) rows = rows.filter(r => r.status === 'missing');
    if (process.argv.includes('--json')) return console.log(JSON.stringify(rows, null, 1));
    const f = (t) => t ? new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    const icon = { 'on-time': 'OK  ', late: 'LATE', missing: 'MISS', pending: 'due ', 'not-assigned': ' -  ' };
    let last = '';
    for (const r of rows.filter(r => r.status !== 'not-assigned')) {
      const head = `${r.task_title} / ${r.part_title} (due ${f(r.deadline)})`;
      if (head !== last) { console.log('\n' + head); last = head; }
      console.log(`  ${icon[r.status]} ${r.member_name}${r.submitted_at ? '  ' + f(r.submitted_at) : ''}${r.versions > 1 ? '  v' + r.versions : ''}`);
    }
    if (!rows.length) console.log('No tasks in the grid.');
  } finally { await c.query('rollback').catch(() => {}); await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
