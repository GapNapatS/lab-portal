// Claude ticks bugs and suggestions, as Gap's admin account through the site's own access rules.
// Members add items in Chat > Bugs and suggestions; nobody ticks them in the app. Gap OKs the wording first:
// without --yes, "done" only PRINTS what it would do.
// Usage: load ~/.lab-portal/secrets.env, then
//   node scripts/feedback.js list [open|done]
//   node scripts/feedback.js done <id> --note "what was done" [--yes]
//   node scripts/feedback.js reopen <id> [--yes]
const { Client } = require('../tests/node_modules/pg');
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th';
const argv = process.argv.slice(2), cmd = argv[0];
const arg = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
const yes = argv.includes('--yes');
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('load ~/.lab-portal/secrets.env first'); process.exit(1); }

(async () => {
  const c = new Client({ host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, database: 'postgres',
    user: 'postgres.besicdfanpioxyteqlrg', password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query('begin');
    const { rows: [gap] } = await c.query('select id from public.members where lower(email) = lower($1)', [ADMIN_EMAIL]);
    if (!gap) throw new Error('admin not found');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: gap.id, role: 'authenticated' })]);
    if (cmd === 'list') {
      const f = argv[1] === 'open' || argv[1] === 'done' ? argv[1] : null;
      const { rows } = await c.query(`select i.id, i.status, i.kind, m.name, i.created_at, i.body, i.resolution from public.feedback_items i left join public.members m on m.id = i.author_id
        ${f ? 'where i.status = $1' : ''} order by i.created_at`, f ? [f] : []);
      for (const r of rows) console.log(`${r.id}  [${r.status}] ${r.kind} · ${r.name} · ${r.created_at.toISOString().slice(0, 16)}\n   ${r.body}${r.resolution ? '\n   -> ' + r.resolution : ''}`);
      if (!rows.length) console.log('(none)');
    } else if (cmd === 'done' || cmd === 'reopen') {
      const id = argv[1], note = arg('--note');
      if (!id) throw new Error('give the item id');
      if (cmd === 'done' && !note) throw new Error('--note "what was done" is required');
      console.log(`${cmd} ${id}${note ? ': ' + note : ''}`);
      if (!yes) { console.log('(not saved: add --yes after Gap OKs it)'); } else {
        const q = cmd === 'done' ? ["update public.feedback_items set status = 'done', resolution = $2, resolved_at = now() where id = $1 returning 1", [id, note]]
          : ["update public.feedback_items set status = 'open', resolution = null, resolved_at = null where id = $1 returning 1", [id]];
        const { rowCount } = await c.query(...q); if (rowCount !== 1) throw new Error('no such item');
        await c.query('commit'); console.log('saved'); return;
      }
    } else if (cmd === 'mark') {
      // Post the "Digested up to here" marker in the Beta testing chat channel. The site folds everything before the latest marker
      // behind a History toggle, so the channel is clean next time. Post only AFTER every item up to now is worked and ticked.
      const MARK = '✅ Digested up to here: everything above this message has been turned into the to-do list and worked on. The to-do list (Bugs and suggestions) has what was done for each item.\n\nWritten by AI, approved by Aj Gap.';
      const { rows: [ch] } = await c.query("select c.id from public.channels c join public.groups g on g.id = c.group_id where g.name = 'Beta testing' order by c.created_at limit 1");
      if (!ch) throw new Error('no Beta testing channel');
      console.log('would post in the Beta testing channel:\n' + MARK);
      if (!yes) { console.log('(not posted: add --yes)'); } else {
        await c.query('insert into public.messages (channel_id, body) values ($1, $2)', [ch.id, MARK]);
        await c.query('commit'); console.log('posted'); return;
      }
    } else console.log('usage: list [open|done] | done <id> --note "…" --yes | reopen <id> --yes | mark --yes');
    await c.query('rollback');
  } catch (e) { await c.query('rollback').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await c.end(); }
})();
