-- A notice goes away when the thing it is about is done (Gap, 3 Dec 2026). Additive: only triggers and one helper; no table changes.
create function private.clear_notices(p_target text, p_kinds text[] default null, p_member uuid default null) returns void
language sql security definer set search_path = '' as $$
  delete from public.notifications where target = p_target and (p_kinds is null or kind = any(p_kinds)) and (p_member is null or member_id = p_member) $$;
revoke all on function private.clear_notices(text, text[], uuid) from public, anon, authenticated;

-- signature request signed / declined / anything but pending -> the asking notices (and nudges) go for everyone
create function private.tg_clear_sig() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'pending' and old.status = 'pending' then perform private.clear_notices('sig:' || new.id, array['signature', 'signature_nudge']); end if;
  return new;
end $$;
create trigger clear_sig after update of status on public.signature_requests for each row execute function private.tg_clear_sig();

-- a task closes -> deadline notices for it go for everyone
create function private.tg_clear_task_closed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'closed' and old.status <> 'closed' then perform private.clear_notices('task:' || new.id, array['assigned', 'reminder', 'late', 'escalation']); end if;
  return new;
end $$;
create trigger clear_task_closed after update of status on public.tasks for each row execute function private.tg_clear_task_closed();

-- I hand in my last open part of a task -> my own deadline notices for it go
create function private.tg_clear_on_submit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.task_parts p where p.task_id = new.task_id
                 and not exists (select 1 from public.submissions s where s.part_id = p.id and s.member_id = new.member_id)) then
    perform private.clear_notices('task:' || new.task_id, array['assigned', 'reminder', 'late', 'escalation'], new.member_id);
  end if;
  return new;
end $$;
create trigger clear_on_submit after insert on public.submissions for each row execute function private.tg_clear_on_submit();

-- a deadline-move request is decided (or withdrawn) -> the asking notice goes for the deciders
create function private.tg_clear_move() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'pending' and old.status = 'pending' then perform private.clear_notices('moves:' || new.id, array['move_request']); end if;
  return new;
end $$;
create trigger clear_move after update of status on public.deadline_move_requests for each row execute function private.tg_clear_move();
