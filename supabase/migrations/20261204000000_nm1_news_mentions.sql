-- nm1 (Gap, 3 Dec 2026): @mentions in News. A person written as <@member id> in a news post gets a bell entry + phone push, like Chat.
-- Additive only: two CHECK constraints on notifications are WIDENED (one new kind, one new target type); nothing is removed, so the previous site keeps working.
-- Privacy: the bell/push carries the post HEADLINE only, never the post text (same rule as every other notification).
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('submission', 'signature', 'signature_nudge', 'mention', 'news_mention', 'assigned', 'reminder', 'late', 'escalation', 'move_request', 'move_decision', 'checked'));
alter table public.notifications drop constraint if exists notifications_target_check;
alter table public.notifications add constraint notifications_target_check check (target ~ '^(task|chan|sig|moves|news):[0-9a-f-]{36}$');

-- Can this member see posts to group g (null = whole lab)? Same rule as public.sees_group, for any member rather than the signed-in one.
create function private.member_sees_group(g uuid, m uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members me where me.id = m and me.status = 'active')
     and (g is null or exists (select 1 from public.members a where a.id = m and a.role = 'admin')
          or exists (select 1 from public.group_members gm where gm.group_id = g and gm.member_id = m)) $$;
revoke all on function private.member_sees_group(uuid, uuid) from public, anon, authenticated;

create function private.tr_news_mention() returns trigger language plpgsql security definer set search_path = '' as $$
declare ids uuid[] := '{}'; r text;
begin
  if new.body is null or position('<@' in new.body) = 0 then return new; end if;
  for r in select (regexp_matches(new.body, '<@([0-9a-f-]{36})>', 'g'))[1] loop ids := ids || r::uuid; end loop;
  if new.body like '%<@&admins>%' or new.body like '%<@everyone>%' then
    ids := ids || case when new.body like '%<@everyone>%' then coalesce((select array_agg(id) from public.members where status = 'active'), '{}') else private.admin_ids() end;
  end if;
  for r in select (regexp_matches(new.body, '<@&([0-9a-f-]{36})>', 'g'))[1] loop
    ids := ids || coalesce((select array_agg(member_id) from public.group_members where group_id = r::uuid), '{}');
  end loop;
  -- once per person per post (the dedupe key): an edit that adds a name tells only the new person
  perform private.notify(array(select distinct x from unnest(ids) x where x is distinct from new.author_id and private.member_sees_group(new.group_id, x)),
    'news_mention', new.title, 'news:' || new.id, 'n:' || new.id);
  return new;
end $$;
create trigger notify_news_mention after insert or update of body on public.announcements for each row execute function private.tr_news_mention();

-- Security gate fixes (3 Dec): a deleted post takes its mention notices with it (the headline was written by the author and must not outlive the post)
create function private.tr_news_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.clear_notices('news:' || old.id, array['news_mention']);
  return old;
end $$;
revoke all on function private.tr_news_gone() from public, anon, authenticated;
create trigger news_gone after delete on public.announcements for each row execute function private.tr_news_gone();

-- ...and a lead cannot post, delete and repost to fill bells: 10 posts an hour (admins are exempt inside rate_guard)
create trigger announcements_rate before insert on public.announcements for each row execute function public.rate_guard('10', '1 hour', 'author_id');
