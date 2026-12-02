-- M3c: role order (Gap 2026-12-02: Discord drag-to-reorder). Lower position = higher in the list; a person is listed
-- under their highest group role. Only the admin reorders (groups_admin policy). Test: tests/m3c.test.js R4.
alter table public.groups add column position int;
update public.groups g set position = r.n from (select id, row_number() over (order by name) as n from public.groups) r where r.id = g.id;
create function public.group_default_position() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.position is null then new.position := coalesce((select max(position) from public.groups), 0) + 1; end if;
  return new;
end $$;
create trigger groups_position before insert on public.groups for each row execute function public.group_default_position();
