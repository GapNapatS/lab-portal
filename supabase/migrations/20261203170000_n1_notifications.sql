-- Row 15b (Gap, 3 Dec 2026): notifications. Bell list, push subscriptions, per-person settings, deadline-move requests, signature snooze,
-- and the database triggers for the instant events. Rules: "Lab Portal — Notifications (row 15b).md". Tests: tests/nb.test.js (NB1-NB14).
-- ADDITIVE ONLY: nothing existing is renamed or dropped, so the previous site release keeps working on this schema.
-- The shared secret and sender address live in private.push_config (filled by scripts, never by a migration, never readable by members).

create extension if not exists pg_net with schema extensions;
create schema if not exists private;

-- ============ Sender configuration + the log of who ever turned push on (both private) ============
create table private.push_config (key text primary key, value text not null);
create table private.push_enabled_log (member_id uuid primary key, first_enabled_at timestamptz not null default now());

-- ============ The bell list: one row per event; only the database writes it ============
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  kind text not null check (kind in ('submission', 'signature', 'signature_nudge', 'mention', 'assigned', 'reminder', 'late', 'escalation', 'move_request', 'move_decision', 'checked')),
  title text not null check (char_length(title) between 1 and 160),               -- card title / channel name / document title ONLY: never feedback, marks or message text
  target text check (target ~ '^(task|chan|sig|moves):[0-9a-f-]{36}$'),             -- where a tap goes
  dedupe_key text,                                                                -- an event the cron may see twice is stored once
  created_at timestamptz not null default now(),
  read_at timestamptz,
  push_state text not null default 'pending' check (push_state in ('pending', 'sent', 'digest', 'suppressed', 'no_subscription', 'unapproved', 'failed')),
  pushed_at timestamptz,
  unique (member_id, dedupe_key)
);
create index on public.notifications (member_id, created_at desc);
create index on public.notifications (created_at) where push_state = 'pending';
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
create policy nt_read on public.notifications for select to authenticated using (member_id = auth.uid());
alter publication supabase_realtime add table public.notifications;

create function public.mark_notifications_read() returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where member_id = auth.uid() and read_at is null $$;
revoke execute on function public.mark_notifications_read() from public, anon;
grant execute on function public.mark_notifications_read() to authenticated;

-- ============ Push subscriptions: one row per device; the person manages their own ============
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 10 and 300),
  auth_key text not null check (char_length(auth_key) between 5 and 100),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (member_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;
create policy ps_own_read on public.push_subscriptions for select to authenticated using (member_id = auth.uid());
create policy ps_own_add on public.push_subscriptions for insert to authenticated with check (member_id = auth.uid() and public.me_active());
create policy ps_own_delete on public.push_subscriptions for delete to authenticated using (member_id = auth.uid());

create function private.log_push_enabled() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.push_enabled_log (member_id) values (new.member_id) on conflict do nothing;
  update public.notification_prefs set push_lost_at = null where member_id = new.member_id;
  return new;
end $$;

-- A phone that changes hands (sign-out, new person on the same Home Screen app): the endpoint moves to the new person.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and member_id <> auth.uid();
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth_key, user_agent) values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key, user_agent = excluded.user_agent;
end $$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- ============ Settings: quiet hours, weekends, time zone ============
create table public.notification_prefs (
  member_id uuid primary key default auth.uid() references public.members(id) on delete cascade,
  tz text not null default 'Asia/Bangkok',
  quiet_start time not null default '17:00',
  quiet_end time not null default '08:00',
  weekends boolean not null default true,                  -- true = no notifications on Saturday/Sunday
  push_lost_at timestamptz,                                -- set by the sender when the phone's subscription died: drives the "turn notifications back on" banner
  updated_at timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
grant insert (member_id, tz, quiet_start, quiet_end, weekends) on public.notification_prefs to authenticated;
grant update (tz, quiet_start, quiet_end, weekends) on public.notification_prefs to authenticated;
create policy np_read on public.notification_prefs for select to authenticated using (member_id = auth.uid());
create policy np_add on public.notification_prefs for insert to authenticated with check (member_id = auth.uid() and public.me_active());
create policy np_edit on public.notification_prefs for update to authenticated using (member_id = auth.uid()) with check (member_id = auth.uid());
create function private.prefs_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.tz) then raise exception 'unknown time zone'; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger prefs_guard before insert or update on public.notification_prefs for each row execute function private.prefs_guard();
create trigger push_enabled_log after insert on public.push_subscriptions for each row execute function private.log_push_enabled();

-- ============ Writing a bell entry + waking the sender ============
create function private.kick_push() returns void language plpgsql security definer set search_path = '' as $$
declare u text; s text;
begin
  select value into u from private.push_config where key = 'url';
  select value into s from private.push_config where key = 'secret';
  if u is null or s is null then return; end if;           -- sender not configured (tests, or push not switched on): the bell list still works
  perform net.http_post(url := u, body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-push-secret', s), timeout_milliseconds := 5000);
exception when others then null;                            -- a failed call must never block a submission or a chat message
end $$;

create function private.notify(p_members uuid[], p_kind text, p_title text, p_target text, p_dedupe text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (member_id, kind, title, target, dedupe_key)
  select m.id, p_kind, left(p_title, 160), p_target, p_dedupe from public.members m where m.id = any(p_members) and m.status = 'active'
  on conflict (member_id, dedupe_key) do nothing;
  perform private.kick_push();
end $$;

create function private.admin_ids() returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from public.members where role = 'admin' and status = 'active' $$;

-- ============ Instant events ============
create function private.tr_submission() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(private.admin_ids(), 'submission', (select title from public.tasks where id = new.task_id), 'task:' || new.task_id);
  return new;
end $$;
create trigger notify_submission after insert on public.submissions for each row execute function private.tr_submission();

create function private.tr_signature() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(private.admin_ids(), 'signature', new.title, 'sig:' || new.id);
  return new;
end $$;
create trigger notify_signature after insert on public.signature_requests for each row execute function private.tr_signature();

-- Can this member see this channel? (same rule as public.can_see_channel, for any member rather than the signed-in one)
create function private.member_sees_channel(ch uuid, m uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members me where me.id = m and me.status = 'active') and exists (select 1 from public.channels c where c.id = ch and (
    exists (select 1 from public.members a where a.id = m and a.role = 'admin')
    or case when exists (select 1 from public.channel_members cm where cm.channel_id = c.id)
            then exists (select 1 from public.channel_members cm where cm.channel_id = c.id and cm.member_id = m)
            else (c.group_id is null or exists (select 1 from public.group_members gm where gm.group_id = c.group_id and gm.member_id = m)) end)) $$;

create function private.tr_mention() returns trigger language plpgsql security definer set search_path = '' as $$
declare ids uuid[] := '{}'; r text; ch text;
begin
  if new.body is null or position('<@' in new.body) = 0 then return new; end if;
  for r in select (regexp_matches(new.body, '<@([0-9a-f-]{36})>', 'g'))[1] loop ids := ids || r::uuid; end loop;
  if new.body like '%<@&admins>%' then ids := ids || private.admin_ids(); end if;
  for r in select (regexp_matches(new.body, '<@&([0-9a-f-]{36})>', 'g'))[1] loop
    ids := ids || coalesce((select array_agg(member_id) from public.group_members where group_id = r::uuid), '{}');
  end loop;
  select name into ch from public.channels where id = new.channel_id;
  perform private.notify(array(select distinct x from unnest(ids) x where x is distinct from new.author_id and private.member_sees_channel(new.channel_id, x)),
    'mention', coalesce(ch, 'chat'), 'chan:' || new.channel_id, 'm:' || new.id);
  return new;
end $$;
create trigger notify_mention after insert on public.messages for each row execute function private.tr_mention();

-- New task: the people it is assigned to hear once it is open (named, group, or the whole lab). The creator is not told about their own task.
create function private.tr_task_open() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'open' and (tg_op = 'INSERT' or old.status is distinct from 'open') then
    perform private.notify(array(select m.id from public.members m where m.status = 'active' and m.id is distinct from new.created_by and public.task_assigned(new.id, m.id)),
      'assigned', new.title, 'task:' || new.id, 'assigned:' || new.id);
  end if;
  return new;
end $$;
create trigger notify_task_open after insert or update of status on public.tasks for each row execute function private.tr_task_open();

create function private.tr_task_member() returns trigger language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  select id, title, status, created_by into t from public.tasks where id = new.task_id;
  if t.status = 'open' and new.member_id is distinct from t.created_by then
    perform private.notify(array[new.member_id], 'assigned', t.title, 'task:' || t.id, 'assigned:' || t.id);
  end if;
  return new;
end $$;
create trigger notify_task_member after insert on public.task_members for each row execute function private.tr_task_member();

create function private.tr_task_group() returns trigger language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  select id, title, status, created_by into t from public.tasks where id = new.task_id;
  if t.status = 'open' then
    perform private.notify(array(select member_id from public.group_members where group_id = new.group_id and member_id is distinct from t.created_by),
      'assigned', t.title, 'task:' || t.id, 'assigned:' || t.id);
  end if;
  return new;
end $$;
create trigger notify_task_group after insert on public.task_groups for each row execute function private.tr_task_group();

-- ============ Deadline-move requests ============
create table public.deadline_move_requests (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.task_parts(id) on delete cascade,
  requester_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  requested_deadline timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused')),
  decided_by uuid references public.members(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index on public.deadline_move_requests (part_id, requester_id) where status = 'pending';
create index on public.deadline_move_requests (requester_id);

-- Who the request goes to: the lead(s) of the card's project group (else of the task's groups), not the requester; nobody left -> the admin(s).
create function private.move_targets(p_part uuid, p_requester uuid) returns setof uuid language sql stable security definer set search_path = '' as $$
  with t as (select tk.id as task_id, pr.group_id as pgid from public.task_parts tp join public.tasks tk on tk.id = tp.task_id
               left join public.projects pr on pr.id = tk.project_id where tp.id = p_part),
  leads as (select distinct gm.member_id from public.group_members gm join public.members m on m.id = gm.member_id and m.status = 'active', t
             where gm.is_lead and gm.member_id <> p_requester
               and (gm.group_id = t.pgid or (t.pgid is null and gm.group_id in (select group_id from public.task_groups where task_id = t.task_id))))
  select member_id from leads
  union all
  select id from public.members where role = 'admin' and status = 'active' and id <> p_requester and not exists (select 1 from leads) $$;

create function public.is_move_target(p_part uuid, p_requester uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and (public.is_admin() or auth.uid() in (select private.move_targets(p_part, p_requester))) $$;
revoke execute on function public.is_move_target(uuid, uuid) from public, anon;
grant execute on function public.is_move_target(uuid, uuid) to authenticated;

alter table public.deadline_move_requests enable row level security;
revoke all on public.deadline_move_requests from anon, authenticated;
grant select on public.deadline_move_requests to authenticated;
grant insert (part_id, requester_id, reason, requested_deadline) on public.deadline_move_requests to authenticated;
create policy dm_read on public.deadline_move_requests for select to authenticated using (requester_id = auth.uid() or public.is_move_target(part_id, requester_id));
create policy dm_add on public.deadline_move_requests for insert to authenticated with check (
  requester_id = auth.uid() and status = 'pending' and public.me_active()
  and exists (select 1 from public.task_parts tp join public.tasks tk on tk.id = tp.task_id where tp.id = part_id and tk.status = 'open' and public.task_assigned(tk.id, auth.uid())));

create function private.tr_move_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.requested_deadline <= now() then raise exception 'the new deadline must be in the future'; end if;
  return new;
end $$;
create trigger move_guard before insert on public.deadline_move_requests for each row execute function private.tr_move_guard();

create function private.tr_move_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array(select private.move_targets(new.part_id, new.requester_id)), 'move_request',
    (select tk.title from public.task_parts tp join public.tasks tk on tk.id = tp.task_id where tp.id = new.part_id), 'moves:' || new.id);
  return new;
end $$;
create trigger notify_move_request after insert on public.deadline_move_requests for each row execute function private.tr_move_request();

create function public.decide_move_request(rid uuid, approve boolean) returns void language plpgsql security definer set search_path = '' as $$
declare r public.deadline_move_requests; tk record;
begin
  select * into r from public.deadline_move_requests where id = rid for update;
  if not found or auth.uid() is null or not public.is_move_target(r.part_id, r.requester_id) then raise exception 'not allowed'; end if;
  if r.status <> 'pending' then raise exception 'already decided'; end if;
  update public.deadline_move_requests set status = case when approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now() where id = rid;
  if approve then update public.task_parts set deadline = r.requested_deadline where id = r.part_id; end if;
  select tk2.id, tk2.title into tk from public.task_parts tp join public.tasks tk2 on tk2.id = tp.task_id where tp.id = r.part_id;
  perform private.notify(array[r.requester_id], 'move_decision', tk.title, 'task:' || tk.id, 'move:' || rid);
end $$;
revoke execute on function public.decide_move_request(uuid, boolean) from public, anon;
grant execute on function public.decide_move_request(uuid, boolean) to authenticated;

-- ============ Signature snooze ("Not signing this now, move it"): default 2 days ============
alter table public.signature_requests add column snoozed_until timestamptz, add column last_nudge_at timestamptz;
create function public.snooze_signature(sid uuid, until timestamptz default null) returns void language plpgsql security definer set search_path = '' as $$
declare u timestamptz := coalesce(until, now() + interval '2 days');
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if u <= now() then raise exception 'the new date must be in the future'; end if;
  update public.signature_requests set snoozed_until = u where id = sid and status = 'pending';
  if not found then raise exception 'only a pending request can be moved'; end if;
end $$;
revoke execute on function public.snooze_signature(uuid, timestamptz) from public, anon;
grant execute on function public.snooze_signature(uuid, timestamptz) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
