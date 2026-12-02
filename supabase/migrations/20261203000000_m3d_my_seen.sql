-- M3d: the admin's own views are recorded too, and everyone can read their OWN seen list (for the unseen-first News order).
create or replace function public.mark_seen(ids uuid[]) returns void language sql security definer set search_path = '' as $$
  insert into public.announcement_views (announcement_id, member_id)
  select a.id, auth.uid() from public.announcements a
  where a.id = any(ids) and auth.uid() is not null and public.me_active() and public.sees_group(a.group_id)
  on conflict (announcement_id, member_id) do update set last_seen_at = now() $$;

create function public.my_seen_ids() returns setof uuid language sql stable security definer set search_path = '' as $$
  select v.announcement_id from public.announcement_views v where v.member_id = auth.uid() and public.me_active() $$;
revoke execute on function public.my_seen_ids() from anon, public;
grant execute on function public.my_seen_ids() to authenticated;
