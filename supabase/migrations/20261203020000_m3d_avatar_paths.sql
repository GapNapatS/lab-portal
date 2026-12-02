-- M3d: profile photos are shown to the whole lab (Gap, 2 Dec): one list of (member, photo path) for active members.
create function public.avatar_paths() returns table (member_id uuid, photo_path text) language sql stable security definer set search_path = '' as $$
  select p.member_id, p.photo_path from public.member_profiles p join public.members m on m.id = p.member_id
  where p.photo_path is not null and m.status = 'active' and public.me_active() $$;
revoke execute on function public.avatar_paths() from anon, public;
grant execute on function public.avatar_paths() to authenticated;
