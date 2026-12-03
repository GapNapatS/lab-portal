// Deletion on request (security fix 11). Dry run by default: shows what would go. Gap OKs, then add --yes.
//   node scripts/forget_member.js <email> [--keep-submissions] [--yes]
// Deletes the person's stored files (Storage API), then runs private.forget_member in ONE transaction. Log the request (date, what was done) in the project sheet.
const fs = require('fs'), os = require('os'), path = require('path');
const { Client } = require('../tests/node_modules/pg');
try { for (const l of fs.readFileSync(path.join(os.homedir(), '.lab-portal', 'secrets.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch {}
const URL = 'https://besicdfanpioxyteqlrg.supabase.co', KEY = process.env.SUPABASE_SERVICE_KEY;
const argv = process.argv.slice(2), email = argv.find(a => !a.startsWith('--')), yes = argv.includes('--yes'), keep = argv.includes('--keep-submissions');
if (!email || !process.env.SUPABASE_DB_PASSWORD || !KEY) { console.error('usage: node scripts/forget_member.js <email> [--keep-submissions] [--yes]  (needs secrets.env)'); process.exit(1); }
(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres', user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const { rows: ms } = await c.query('select id, name, email, status, role from public.members where lower(email) = lower($1) or lower(personal_email) = lower($1)', [email]);
    if (ms.length !== 1) throw new Error(ms.length ? 'more than one member matches that email' : 'no member with that email');
    const m = ms[0]; if (m.role === 'admin') throw new Error('refusing to forget an admin');
    // stored files that go: avatar, emoji, chat files and signature folders of this person; their submission files only when submissions are deleted too.
    // Library files are shared lab material and are NOT touched (Gap decides case by case).
    const { rows: files } = await c.query(`select bucket_id, name from storage.objects where (bucket_id in ('avatars', 'emoji', 'chat') and (owner_id = $1::text or name like $1::text || '/%'))
        or (bucket_id = 'signatures' and name like $1::text || '/%')
      union select 'submissions', file_path from public.submissions where $2::boolean = false and member_id = $1::uuid and file_path is not null`, [m.id, keep]);
    const { rows: [polls] } = await c.query('select count(*)::int n from public.polls where created_by = $1::uuid', [m.id]);
    console.log(`${m.name} <${m.email}> [${m.status}] id ${m.id}
files to delete: ${files.length}${files.length ? ' (' + [...new Set(files.map(f => f.bucket_id))].join(', ') + ')' : ''}
submissions: ${keep ? 'KEPT (account scrubbed)' : 'DELETED'}
polls they created (deleted with their votes, in delete mode): ${polls.n}`);
    if (!yes) { console.log('(dry run: nothing changed; add --yes after Gap OKs)'); return; }
    await c.query('begin'); const { rows } = await c.query('select * from private.forget_member($1, $2)', [m.id, keep]); await c.query('commit');   // database first; files only after it worked
    for (const r of rows) console.log(`  ${r.what}: ${r.n}`);
    for (const b of [...new Set(files.map(f => f.bucket_id))]) {
      const r = await fetch(`${URL}/storage/v1/object/${b}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + KEY, apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: files.filter(f => f.bucket_id === b).map(f => f.name) }) });
      console.log(`  files in ${b}: ${r.ok ? 'deleted' : 'FAILED ' + r.status + ' (the data is already gone; retry the file delete by hand)'}`);
    }
    console.log('done. Now log it in the project sheet (date, what was done).');
  } catch (e) { await c.query('rollback').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await c.end(); }
})();
