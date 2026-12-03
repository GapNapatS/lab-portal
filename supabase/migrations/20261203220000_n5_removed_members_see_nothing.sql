-- A removed member must read nothing: not their old notices, not their group links. (Their own members row stays readable so the app can say "your access has ended".)
drop policy nt_read on public.notifications;
create policy nt_read on public.notifications for select to authenticated using (member_id = auth.uid() and public.me_active());

create or replace function public.mark_notifications_read() returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where member_id = auth.uid() and read_at is null and public.me_active() $$;

drop policy gm_read on public.group_members;
create policy gm_read on public.group_members for select to authenticated
  using (public.is_admin() or (public.me_active() and (member_id = auth.uid() or public.in_group(group_id))));
