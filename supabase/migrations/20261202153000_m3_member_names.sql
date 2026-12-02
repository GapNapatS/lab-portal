-- Names (only) of active members, for chat and announcements across groups. No emails.
create function public.member_names() returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name from public.members m where m.status = 'active' and public.me_active() order by m.name $$;
revoke execute on function public.member_names() from anon;
