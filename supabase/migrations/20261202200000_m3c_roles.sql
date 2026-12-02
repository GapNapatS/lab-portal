-- M3c step 3: People = Discord member list + roles. Groups are coloured roles; Admin and Lead are roles too.
-- Tests: tests/m3c.test.js (R1-R3).

-- ============ Group colours (Discord's role palette) ============
alter table public.groups add column color text check (color ~ '^#[0-9a-fA-F]{6}$');
create function public.group_default_color() returns trigger language plpgsql set search_path = '' as $$
declare pal text[] := array['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#e67e22'];
begin
  if new.color is null then new.color := pal[1 + (select count(*) from public.groups) % 8]; end if;
  return new;
end $$;
create trigger groups_color before insert on public.groups for each row execute function public.group_default_color();
update public.groups g set color = (array['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#e67e22'])[1 + (r.n - 1) % 8]
  from (select id, row_number() over (order by created_at, id) as n from public.groups) r where r.id = g.id and g.color is null;

-- ============ Member list for everyone (names + roles only; never emails), like Discord's ============
create function public.member_list() returns table (id uuid, name text, is_admin boolean, groups jsonb)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name, m.role = 'admin',
    coalesce((select jsonb_agg(jsonb_build_object('group_id', gm.group_id, 'is_lead', gm.is_lead) order by gm.group_id)
              from public.group_members gm where gm.member_id = m.id), '[]'::jsonb)
  from public.members m where m.status = 'active' and public.me_active() order by m.name $$;
revoke execute on function public.member_list() from anon;

-- ============ Never lose the last admin (lock-out guard) ============
create function public.keep_an_admin() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.role = 'admin' and old.status = 'active' and (new.role <> 'admin' or new.status <> 'active')
     and not exists (select 1 from public.members where role = 'admin' and status = 'active' and id <> old.id) then
    raise exception 'the lab must keep at least one admin';
  end if;
  return new;
end $$;
create trigger members_keep_admin before update on public.members for each row execute function public.keep_an_admin();
