-- Security pass 2 (3 Dec 2026), fixes 2 and 3.
-- Fix 2: Postgres lets everyone (PUBLIC) run every function. `revoke ... from anon` did nothing while PUBLIC kept the right,
-- so signed-out callers got answers instead of "permission denied". Close it for PUBLIC and anon, re-open for signed-in users,
-- and make tomorrow's functions and tables start closed too. The keep-alive ping stays public.
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated;
grant  execute on function public.ping() to anon;
alter default privileges for role postgres revoke execute on routines from public;
alter default privileges for role postgres in schema public revoke execute on routines from anon;
alter default privileges for role postgres in schema public grant execute on routines to authenticated;
revoke all on all tables in schema public from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;

-- task_assigned(t, m) answered about OTHER people for anyone; now only active members (and the SQL tests / server scripts, which have no auth.uid()).
create or replace function public.task_assigned(t uuid, m uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select (auth.uid() is null or public.me_active()) and (
         exists (select 1 from public.tasks where id = t and assign_all)
      or exists (select 1 from public.task_members where task_id = t and member_id = m)
      or exists (select 1 from public.task_groups tg join public.group_members gm on gm.group_id = tg.group_id
                 where tg.task_id = t and gm.member_id = m)) $$;
revoke execute on function public.task_assigned(uuid, uuid) from public, anon;
grant  execute on function public.task_assigned(uuid, uuid) to authenticated;

-- Fix 3: links in cards must be http(s) (a javascript: link in an href runs code when clicked). Checked first: no live row breaks this.
alter table public.tasks add constraint tasks_brief_url_http check (brief_url is null or brief_url ~* '^https?://\S+$');
alter table public.tasks add constraint tasks_done_url_http  check (done_url  is null or done_url  ~* '^https?://\S+$');
