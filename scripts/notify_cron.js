// Row 15b step 4: the 5-minute job. Reads the situation, asks notify_cron_lib.plan() what is due, writes bell entries (once each, by dedupe key),
// wakes the sender, and logs a line. Target = beta unless LAB_TARGET=prod (production only after security-manager and Gap's OK).
//   node scripts/notify_cron.js            run for real      node scripts/notify_cron.js --dry   print the plan, write nothing
const { Client } = require('../tests/node_modules/pg');
const T = require('./target.js'), { plan } = require('./notify_cron_lib.js');
const dry = process.argv.includes('--dry');
(async () => {
  if (!T.password) throw new Error(T.pwEnv + ' not set');
  const c = new Client({ host: T.host, port: 5432, database: 'postgres', user: 'postgres.' + T.ref, password: T.password, ssl: require('./db_ssl.js') });
  await c.connect();
  try {
    const now = new Date();
    const q = async (sql, p) => (await c.query(sql, p)).rows;
    const parts = await q(`
      select tp.id as part_id, tp.task_id, tk.title, tk.mode, tp.deadline, (tk.done_at is not null) as done_card,
        coalesce((select array_agg(m.id) from public.members m where m.status = 'active' and m.role <> 'admin' and public.task_assigned(tk.id, m.id)), '{}') as owners,
        coalesce((select array_agg(distinct s.member_id) from public.submissions s where s.part_id = tp.id), '{}') as submitters,
        coalesce((select array_agg(distinct gm.member_id) from public.group_members gm join public.members lm on lm.id = gm.member_id and lm.status = 'active'
                   where gm.is_lead and (gm.group_id = pr.group_id or (pr.group_id is null and gm.group_id in (select group_id from public.task_groups where task_id = tk.id)))), '{}') as lead_ids
      from public.task_parts tp join public.tasks tk on tk.id = tp.task_id left join public.projects pr on pr.id = tk.project_id
      where tk.status = 'open' and tp.deadline > now() - interval '10 days' and tp.deadline < now() + interval '3 days'`);
    const prefsRows = await q('select member_id, tz, quiet_start, quiet_end, weekends from public.notification_prefs');
    const sigs = await q("select id, title, created_at, last_nudge_at, snoozed_until from public.signature_requests where status = 'pending'");
    const subs = await q("select s.id, s.member_id, s.task_id, tk.title, s.submitted_at from public.submissions s join public.tasks tk on tk.id = s.task_id where s.submitted_at > now() - interval '2 days'");
    const admins = (await q("select id from public.members where role = 'admin' and status = 'active'")).map(r => r.id);
    const snapshot = {
      parts: parts.map(r => ({ partId: r.part_id, taskId: r.task_id, title: r.title, mode: r.mode, deadline: new Date(r.deadline), owners: r.owners, submitters: r.submitters, leadIds: r.lead_ids, doneCard: r.done_card })),
      prefs: Object.fromEntries(prefsRows.map(p => [p.member_id, { tz: p.tz, quietStart: String(p.quiet_start).slice(0, 5), quietEnd: String(p.quiet_end).slice(0, 5), weekends: p.weekends }])),
      adminIds: admins,
      signatures: sigs.map(s => ({ id: s.id, title: s.title, createdAt: new Date(s.created_at), lastNudgeAt: s.last_nudge_at && new Date(s.last_nudge_at), snoozeUntil: s.snoozed_until && new Date(s.snoozed_until) })),
      submissions: subs.map(s => ({ id: s.id, memberId: s.member_id, taskId: s.task_id, title: s.title, submittedAt: new Date(s.submitted_at) })),
    };
    const out = plan(snapshot, now);
    let added = 0;
    if (!dry) {
      for (const i of out.items) {
        const r = await c.query(`with ins as (insert into public.notifications (member_id, kind, title, target, dedupe_key)
          select m.id, $2, left($3, 160), $4, $5 from public.members m where m.id = $1 and m.status = 'active' on conflict (member_id, dedupe_key) do nothing returning 1) select count(*)::int n from ins`,
          [i.memberId, i.kind, i.title, i.target, i.dedupe]);
        added += r.rows[0].n;
      }
      for (const n of out.nudged) await c.query('update public.signature_requests set last_nudge_at = $2 where id = $1', [n.id, n.at]);
      if (added || true) await c.query('select private.kick_push()');                  // also flushes anything held through quiet hours
    }
    console.log(`${now.toISOString()} [${T.name}] planned=${out.items.length} new=${dry ? '(dry)' : added} signature_nudges=${out.nudged.length}`);
    if (dry) console.log(JSON.stringify(out.items, null, 1));
  } finally { await c.end(); }
})().catch((e) => { console.error('notify_cron FAILED: ' + e.message); process.exit(1); });
