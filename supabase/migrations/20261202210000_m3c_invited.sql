-- M3c: invited people (Gap, 2026-12-02): the admin puts a person on the list by name before they register,
-- gives them tasks, and records work that came in by email; when they sign in and ask to join, the admin links
-- the request to their name and everything moves over. Tests: tests/m3c.test.js (I1-I3).

-- An invited row has no sign-in account behind it, so members.id no longer has to be an auth user.
alter table public.members drop constraint members_id_fkey;
alter table public.members alter column id set default gen_random_uuid();
alter table public.members alter column email drop not null;
alter table public.members drop constraint members_status_check;
alter table public.members add constraint members_status_check check (status in ('invited', 'pending', 'active', 'removed'));
alter table public.members add constraint members_email_unless_invited check (status = 'invited' or email is not null);
alter table public.members add constraint members_invited_are_members check (status <> 'invited' or role = 'member');

create function public.members_invite_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- an admin may add only 'invited' rows by hand: active/pending rows come from a real sign-in (join request)
  if auth.uid() is not null and public.is_admin() and new.id is distinct from auth.uid() and new.status <> 'invited' then
    raise exception 'add people as invited; they become active when their sign-in is linked';
  end if;
  if new.status = 'invited' then new.email := null; new.personal_email := null; end if;
  return new;
end $$;
create trigger members_invite_guard before insert on public.members for each row execute function public.members_invite_guard();
create policy members_admin_invite on public.members for insert to authenticated
  with check (public.is_admin() and status = 'invited');

-- Work that reached the admin another way (email) is recorded for an invited person, with the real received time.
alter table public.submissions add column recorded_by uuid references public.members(id) on delete set null;
create or replace function public.submissions_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.task_id := (select task_id from public.task_parts where id = new.part_id);
  if auth.uid() is not null then
    if public.is_admin() and new.member_id is distinct from auth.uid()
       and exists (select 1 from public.members where id = new.member_id and status = 'invited') then
      new.recorded_by := auth.uid();                       -- recorded for them; submitted_at may be the real received time
      if new.submitted_at is null or new.submitted_at > now() then new.submitted_at := now(); end if;
    else                                                    -- B9/B11: owner and time come from the server
      new.member_id := auth.uid(); new.submitted_at := now(); new.recorded_by := null;
    end if;
  end if;
  if new.file_path is not null and new.file_path not like new.task_id::text || '/' || new.member_id::text || '/%' then
    raise exception 'file must be in your own folder for this task';
  end if;
  return new;
end $$;
create policy subs_admin_record on public.submissions for insert to authenticated
  with check (public.is_admin() and recorded_by = auth.uid()
    and exists (select 1 from public.members where id = member_id and status = 'invited'));

-- The grid lists invited people too (they have work due even before they register).
create or replace function public.who_submitted() returns table (task_id uuid, task_title text, part_id uuid, part_title text,
  deadline timestamptz, member_id uuid, member_name text, status text, submission_id uuid, submitted_at timestamptz, versions int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare admin boolean := public.is_admin();
begin
  if not admin and not public.is_lead_any() then raise exception 'not allowed'; end if;
  return query
  with ms as (
    select m.id, m.name from public.members m
    where m.status in ('active', 'invited') and m.role <> 'admin'
      and (admin or exists (select 1 from public.group_members gm where gm.member_id = m.id and public.leads_group(gm.group_id)))
  ), ps as (
    select t.id as tid, t.title as ttitle, p.id as pid, p.title as ptitle, p.deadline, p.position, t.created_at
    from public.tasks t join public.task_parts p on p.task_id = t.id
    where t.status <> 'draft' and (admin or public.can_see_task(t.id))
  ), latest as (
    select distinct on (s.part_id, s.member_id) s.part_id, s.member_id, s.id, s.submitted_at,
      count(*) over (partition by s.part_id, s.member_id)::int as n
    from public.submissions s order by s.part_id, s.member_id, s.submitted_at desc
  )
  select ps.tid, ps.ttitle, ps.pid, ps.ptitle, ps.deadline, ms.id, ms.name,
    case when not public.task_assigned(ps.tid, ms.id) then 'not-assigned'
         when l.id is not null then case when l.submitted_at > ps.deadline then 'late' else 'on-time' end
         when now() > ps.deadline then 'missing' else 'pending' end,
    l.id, l.submitted_at, coalesce(l.n, 0)
  from ps cross join ms
  left join latest l on l.part_id = ps.pid and l.member_id = ms.id
  order by ps.created_at, ps.position, ms.name;
end $$;

-- Link an invited name to a real account's join request (admin): move everything over, drop the name row, approve.
create function public.link_member(invited uuid, account uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if not exists (select 1 from public.members where id = invited and status = 'invited') then raise exception 'first id must be an invited name'; end if;
  if not exists (select 1 from public.members where id = account and status in ('pending', 'active') and email is not null) then
    raise exception 'second id must be a signed-in account'; end if;
  insert into public.group_members (group_id, member_id, is_lead)
    select group_id, account, is_lead from public.group_members where member_id = invited on conflict do nothing;
  insert into public.task_members (task_id, member_id)
    select task_id, account from public.task_members where member_id = invited on conflict do nothing;
  update public.submissions set member_id = account where member_id = invited;
  delete from public.members where id = invited;
  update public.members set status = 'active' where id = account and status = 'pending';
end $$;
revoke execute on function public.link_member(uuid, uuid) from anon, public;
grant execute on function public.link_member(uuid, uuid) to authenticated;
