// Claude sets and checks tasks for Gap, as Gap's admin account through the site's own access rules.
// Gap OKs the exact task first: without --yes, "add" and "status" only PRINT what they would do.
// Usage: load ~/.lab-portal/secrets.env, then
//   node scripts/tasks.js list
//   node scripts/tasks.js add --title "…" [--brief "…" | --brief-file f.md] --part "Draft|2026-12-10 17:00" [--part …]
//        [--to "Group name" | --to-all | --to-names "Name A, Name B"] [--group-task] [--open] [--yes]
//        (times are Bangkok; status is draft unless --open)
//   node scripts/tasks.js status <task id> open|closed|draft [--yes]
// Who submitted: node scripts/who_submitted.js
const fs = require('fs');
const { Client } = require('../tests/node_modules/pg');
const ADMIN_EMAIL = process.env.LAB_ADMIN_EMAIL || 'napat.sr@chula.ac.th';
const argv = process.argv.slice(2), cmd = argv[0];
const arg = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
const all = (k) => argv.flatMap((a, i) => a === k ? [argv[i + 1]] : []);
const has = (k) => argv.includes(k), yes = has('--yes');
if (!process.env.SUPABASE_DB_PASSWORD) { console.error('load ~/.lab-portal/secrets.env first'); process.exit(1); }
const bkk = (s) => { const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(s.trim()); if (!m) throw new Error('deadline must look like 2026-12-10 17:00: ' + s); return new Date(`${m[1]}T${m[2]}:00+07:00`); };
const show = (d) => d.toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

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
      const { rows } = await c.query(`select t.id, t.title, t.status, t.mode, t.assign_all,
          (select string_agg(p.title || ' due ' || to_char(p.deadline at time zone 'Asia/Bangkok', 'DD Mon HH24:MI'), ' · ' order by p.position) from public.task_parts p where p.task_id = t.id) as parts
        from public.tasks t order by t.created_at desc`);
      rows.forEach(r => console.log(`${r.id}  [${r.status}${r.mode === 'group' ? ', group' : ''}] ${r.title}${r.assign_all ? ' (whole lab)' : ''}\n    ${r.parts || 'no parts'}`));
      await c.query('rollback'); return;
    }
    if (cmd === 'add') {
      const title = (arg('--title') || '').trim(); if (!title) throw new Error('--title is required');
      const brief = (arg('--brief-file') ? fs.readFileSync(arg('--brief-file'), 'utf8') : (arg('--brief') || '')).trim() || null;
      const parts = all('--part').map(p => { const [t, d] = p.split('|'); if (!t || !d) throw new Error('--part "Name|2026-12-10 17:00"'); return { title: t.trim(), deadline: bkk(d) }; });
      if (!parts.length) throw new Error('add at least one --part');
      let groups = [], people = [];
      if (arg('--to')) { const { rows } = await c.query('select id, name from public.groups where lower(name) = lower($1)', [arg('--to')]); if (!rows.length) throw new Error('no group ' + arg('--to')); groups = rows; }
      if (arg('--to-names')) for (const n of arg('--to-names').split(',').map(x => x.trim()).filter(Boolean)) {
        const { rows } = await c.query("select id, name, status from public.members where lower(name) = lower($1) and status in ('active', 'invited')", [n]);
        if (rows.length !== 1) throw new Error(`name "${n}" matched ${rows.length} people (invite them first in People)`); people.push(rows[0]); }
      const toAll = has('--to-all'), status = has('--open') ? 'open' : 'draft';
      if (!toAll && !groups.length && !people.length) throw new Error('say who it is for: --to, --to-all or --to-names');
      console.log(`\n--- TASK PREVIEW (${status}${has('--group-task') ? ', group task' : ''}) ---\n${title}\n${brief ? brief + '\n' : ''}For: ${toAll ? 'whole lab' : [...groups.map(g => 'group ' + g.name), ...people.map(p => p.name + (p.status === 'invited' ? ' (invited)' : ''))].join(', ')}`);
      parts.forEach(p => console.log(`  • ${p.title}: due ${show(p.deadline)}`));
      if (!yes) { console.log('---\nNot saved. Re-run with --yes once Gap has OKed it.'); await c.query('rollback'); return; }
      const { rows: [t] } = await c.query('insert into public.tasks (title, brief, status, mode, assign_all) values ($1, $2, $3, $4, $5) returning id',
        [title, brief, status, has('--group-task') ? 'group' : 'individual', toAll]);
      for (const [i, p] of parts.entries()) await c.query('insert into public.task_parts (task_id, title, deadline, position) values ($1, $2, $3, $4)', [t.id, p.title, p.deadline, i + 1]);
      for (const g of groups) await c.query('insert into public.task_groups (task_id, group_id) values ($1, $2)', [t.id, g.id]);
      for (const p of people) await c.query('insert into public.task_members (task_id, member_id) values ($1, $2)', [t.id, p.id]);
      await c.query('commit'); console.log(`Saved ✅ ${t.id}`); return;
    }
    if (cmd === 'status') {
      const [id, to] = argv.slice(1); if (!['open', 'closed', 'draft'].includes(to)) throw new Error('status <id> open|closed|draft');
      const { rows: [t] } = await c.query('select title, status from public.tasks where id = $1', [id]); if (!t) throw new Error('no task with that id');
      console.log(`"${t.title}": ${t.status} → ${to}`);
      if (!yes) { console.log('Not changed. Re-run with --yes once Gap has OKed it.'); await c.query('rollback'); return; }
      await c.query('update public.tasks set status = $2 where id = $1', [id, to]); await c.query('commit'); console.log('Done ✅'); return;
    }
    throw new Error('commands: list | add | status');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
