// Claude manages News for Gap: list, edit, delete (posting: scripts/post_news.js). Acts as Gap's admin account
// through the site's own access rules (row-level security), so it can do only what Gap can do on the site.
// Gap OKs the exact change first: without --yes every command only PRINTS what it would do.
// Usage: load ~/.lab-portal/secrets.env, then
//   node scripts/news.js list
//   node scripts/news.js edit <post id> [--title "…"] [--body "…" | --body-file f.md] [--yes]
//        (an edit by Claude puts the "Written by AI, approved by Aj Gap." label on the post)
//   node scripts/news.js delete <post id> [--yes]   (photo files are removed with: node scripts/storage.js, see Files)
const fs = require('fs');
const { Client } = require('../tests/node_modules/pg');
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th';
const SIGN_OFF = 'Written by AI, approved by Aj Gap.';
const [cmd, id] = process.argv.slice(2);
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const yes = process.argv.includes('--yes');
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('load ~/.lab-portal/secrets.env first'); process.exit(1); }

(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const asGap = async (gap) => { await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: gap, role: 'authenticated' })]); };
  try {
    await c.query('begin');
    const { rows: [gap] } = await c.query('select id from public.members where lower(email) = lower($1)', [ADMIN_EMAIL]);
    if (!gap) throw new Error('admin not found');
    if (cmd === 'list') {
      const { rows } = await c.query(`select a.id, a.title, a.created_at, a.ai_written, coalesce(g.name, 'whole lab') as to_whom,
          (select count(*) from public.announcement_photos p where p.announcement_id = a.id) as photos,
          (select count(*) from public.announcement_reads r where r.announcement_id = a.id) as reads
        from public.announcements a left join public.groups g on g.id = a.group_id order by a.created_at desc limit 50`);
      rows.forEach(r => console.log(`${r.id}  ${r.created_at.toISOString().slice(0, 16)}  [${r.to_whom}] ${r.title}${r.ai_written ? '  (AI label)' : ''}  · ${r.photos} photo(s) · read by ${r.reads}`));
      await c.query('rollback'); return;
    }
    if (!id) throw new Error('give the post id (see: list)');
    const { rows: [a] } = await c.query('select * from public.announcements where id = $1', [id]);
    if (!a) throw new Error('no post with that id');
    if (cmd === 'edit') {
      const title = (arg('--title') ?? a.title).trim();
      let body = arg('--body-file') ? fs.readFileSync(arg('--body-file'), 'utf8') : (arg('--body') ?? a.body);
      body = body.trim(); if (body.endsWith(SIGN_OFF)) body = body.slice(0, -SIGN_OFF.length).trim();
      console.log(`\n--- EDIT PREVIEW ---\n${title.toUpperCase()}\n\n${body ? body + '\n\n' : ''}${SIGN_OFF}\n---`);
      if (!yes) { console.log('Not changed. Re-run with --yes once Gap has OKed this exact text.'); await c.query('rollback'); return; }
      await asGap(gap.id);
      const r = await c.query('update public.announcements set title = $2, body = $3 where id = $1 returning id', [id, title, body]);
      if (!r.rowCount) throw new Error('refused: only the post\'s author can edit it (the site\'s rule)');
      await c.query('reset role');
      await c.query('update public.announcements set ai_written = true where id = $1', [id]);
      await c.query('commit'); console.log('Edited ✅'); return;
    }
    if (cmd === 'delete') {
      const { rows: ph } = await c.query('select path from public.announcement_photos where announcement_id = $1', [id]);
      console.log(`Would delete "${a.title}" (${ph.length} photo file(s): remove them with node scripts/storage.js rm news ${ph.map(p => p.path).join(' ') || '-'})`);
      if (!yes) { console.log('Not deleted. Re-run with --yes once Gap has OKed it.'); await c.query('rollback'); return; }
      await asGap(gap.id);
      const r = await c.query('delete from public.announcements where id = $1', [id]);
      if (!r.rowCount) throw new Error('refused by the access rules');
      await c.query('commit'); console.log('Deleted ✅'); return;
    }
    throw new Error('commands: list | edit <id> | delete <id>');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
