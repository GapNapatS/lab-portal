// Monthly retention clean-up (security fix 11). Dry run by default; Gap OKs, then --yes.
//   node scripts/retention.js [--yes]
// Numbers (proposal, set in private.apply_retention): messages 2 years, channel reads and announcement views 1 year, submissions 5 years.
const fs = require('fs'), os = require('os'), path = require('path');
const { Client } = require('../tests/node_modules/pg');
try { for (const l of fs.readFileSync(path.join(os.homedir(), '.lab-portal', 'secrets.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch {}
const yes = process.argv.includes('--yes'), URL = 'https://besicdfanpioxyteqlrg.supabase.co', KEY = process.env.SUPABASE_SERVICE_KEY;
(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres', user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    // stored files that belong to rows about to go (chat files of old messages, submission files of old submissions): listed first, deleted after the database step
    const { rows: files } = await c.query(`select 'chat' b, file_path p from public.messages where created_at < now() - interval '2 years' and file_path is not null
      union select 'submissions', file_path from public.submissions where submitted_at < now() - interval '5 years' and file_path is not null`);
    console.log(`${yes ? 'will delete' : 'would delete'} ${files.length} stored files with them`);
    await c.query('begin'); const { rows } = await c.query('select * from private.apply_retention($1)', [!yes]); await c.query('commit');
    for (const r of rows) console.log(`${yes ? 'deleted' : 'would delete'} ${r.n} ${r.what}`);
    if (yes && files.length) { if (!KEY) throw new Error('no SUPABASE_SERVICE_KEY: rows deleted, files not'); for (const b of ['chat', 'submissions']) { const ps = files.filter(f => f.b === b).map(f => f.p); if (!ps.length) continue;
      const x = await fetch(`${URL}/storage/v1/object/${b}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + KEY, apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: ps }) }); console.log(`files in ${b}: ${x.ok ? 'deleted' : 'FAILED ' + x.status}`); } }
    if (!yes) console.log('(dry run: nothing changed; add --yes after Gap OKs)');
  } catch (e) { await c.query('rollback').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await c.end(); }
})();
