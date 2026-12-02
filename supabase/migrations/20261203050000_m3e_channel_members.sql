-- M3e: channels with hand-picked people (Gap, 2 Dec 2026: "it might just be me and the student"; pick at creation and edit later).
-- A channel with picked people is seen only by them and admins; a channel with nobody picked follows its group as before.
-- Also: linking an invited name to a sign-in now carries over picked channels and M3e ownership (cards, stages, projects).
-- Tests: tests/m3e.test.js CM1-CM3.

create table public.channel_members (
  channel_id uuid not null references public.channels(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (channel_id, member_id)
);
alter table public.channel_members enable row level security;
revoke all on public.channel_members from anon;
grant select, insert, delete on public.channel_members to authenticated;

create or replace function public.can_see_channel(ch uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.channels c where c.id = ch and (
    public.is_admin()
    or case when exists (select 1 from public.channel_members cm where cm.channel_id = c.id)
            then exists (select 1 from public.channel_members cm where cm.channel_id = c.id and cm.member_id = auth.uid())
            else public.sees_group(c.group_id) end)) $$;

create policy cm_read on public.channel_members for select to authenticated using (public.is_admin() or member_id = auth.uid());
create policy cm_admin_add on public.channel_members for insert to authenticated with check (public.is_admin());
create policy cm_admin_remove on public.channel_members for delete to authenticated using (public.is_admin());

drop policy ch_read on public.channels;
create policy ch_read on public.channels for select to authenticated using (public.can_see_channel(id));

create or replace function public.channel_unread() returns table (channel_id uuid, unread bigint, mentions bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(m.id), count(m.id) filter (where m.body like '%<@' || auth.uid()::text || '>%'
      or exists (select 1 from public.messages o where o.id = m.reply_to and o.author_id = auth.uid()))
  from public.channels c
  left join public.channel_reads r on r.channel_id = c.id and r.member_id = auth.uid()
  left join public.messages m on m.channel_id = c.id and m.author_id is distinct from auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  where public.can_see_channel(c.id)
  group by c.id $$;

create or replace function public.link_member(invited uuid, account uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if not exists (select 1 from public.members where id = invited and status = 'invited') then raise exception 'first id must be an invited name'; end if;
  if not exists (select 1 from public.members where id = account and status in ('pending', 'active') and email is not null) then
    raise exception 'second id must be a signed-in account'; end if;
  insert into public.group_members (group_id, member_id, is_lead)
    select group_id, account, is_lead from public.group_members where member_id = invited on conflict do nothing;
  insert into public.task_members (task_id, member_id)
    select task_id, account from public.task_members where member_id = invited on conflict do nothing;
  insert into public.channel_members (channel_id, member_id)
    select channel_id, account from public.channel_members where member_id = invited on conflict do nothing;
  update public.submissions set member_id = account where member_id = invited;
  update public.tasks set owner_id = account where owner_id = invited;
  update public.stages set owner_id = account where owner_id = invited;
  update public.projects set owner_id = account where owner_id = invited;
  delete from public.members where id = invited;
  update public.members set status = 'active' where id = account and status = 'pending';
end $$;
