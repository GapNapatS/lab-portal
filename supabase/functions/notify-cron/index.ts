// Row 15b: the 5-minute reminder job, run INSIDE Supabase (called by pg_cron through private.kick_cron). Replaces the GitHub Actions copy, so no database-owner password lives on GitHub.
// Same job as scripts/notify_cron.js: read the situation, ask plan() what is due, write bell entries once each (dedupe key), mark signature nudges, wake the sender.
// Auth: header x-push-secret = function secret PUSH_SHARED_SECRET (same as send-push). SUPABASE_DB_URL is provided by the platform.
import postgres from 'npm:postgres@3.4.5';
import { plan } from '../_shared/notify_cron_lib.mjs';

const SECRET = Deno.env.get('PUSH_SHARED_SECRET') || '', DB = Deno.env.get('SUPABASE_DB_URL')!;
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

async function run() {
  const sql = postgres(DB, { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 10 });
  try {
    const now = new Date();
    const q = (text: string) => sql.unsafe(text) as Promise<any[]>;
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
    const admins = (await q("select id from public.members where role = 'admin' and status = 'active'")).map((r) => r.id);
    const snapshot = {
      parts: parts.map((r) => ({ partId: r.part_id, taskId: r.task_id, title: r.title, mode: r.mode, deadline: new Date(r.deadline), owners: r.owners, submitters: r.submitters, leadIds: r.lead_ids, doneCard: r.done_card })),
      prefs: Object.fromEntries(prefsRows.map((p) => [p.member_id, { tz: p.tz, quietStart: String(p.quiet_start).slice(0, 5), quietEnd: String(p.quiet_end).slice(0, 5), weekends: p.weekends }])),
      adminIds: admins,
      signatures: sigs.map((s) => ({ id: s.id, title: s.title, createdAt: new Date(s.created_at), lastNudgeAt: s.last_nudge_at && new Date(s.last_nudge_at), snoozeUntil: s.snoozed_until && new Date(s.snoozed_until) })),
      submissions: subs.map((s) => ({ id: s.id, memberId: s.member_id, taskId: s.task_id, title: s.title, submittedAt: new Date(s.submitted_at) })),
    };
    const out = plan(snapshot, now);
    let added = 0;
    for (const i of out.items) {
      const r = await sql`with ins as (insert into public.notifications (member_id, kind, title, target, dedupe_key)
        select m.id, ${i.kind}, left(${i.title}, 160), ${i.target}, ${i.dedupe} from public.members m where m.id = ${i.memberId} and m.status = 'active' on conflict (member_id, dedupe_key) do nothing returning 1) select count(*)::int n from ins`;
      added += r[0].n;
    }
    for (const n of out.nudged) await sql`update public.signature_requests set last_nudge_at = ${n.at} where id = ${n.id}`;
    await sql`select private.kick_push()`;     // also flushes anything held through quiet hours
    return { planned: out.items.length, new: added, signature_nudges: out.nudged.length };
  } finally { await sql.end({ timeout: 2 }); }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (!SECRET || !same(req.headers.get('x-push-secret') || '', SECRET)) return new Response('forbidden', { status: 403 });
  try { return Response.json(await run()); } catch (e) { console.error('notify-cron failed', String(e)); return Response.json({ error: 'failed' }, { status: 500 }); }
});
