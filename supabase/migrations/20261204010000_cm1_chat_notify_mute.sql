-- cm1 (Gap, 3-4 Dec 2026): every chat notifies like a normal chat app, and each member can mute a chat for a chosen time.
-- Tests: tests/cm1.test.js (CM1-CM10). ADDITIVE ONLY: one CHECK widened (kind 'chat'), one new table, new functions/triggers.
-- Rules: a new message gives each person who can see the channel (not the author, not muted) ONE unread notice per channel (the bell never floods);
-- opening the channel clears it. The notice carries the CHANNEL NAME only, never message text (same privacy rule as every notification).
-- A mention still gets through a mute (it already has its own notice); a mentioned person gets no second, chat notice for the same message.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('submission', 'signature', 'signature_nudge', 'mention', 'news_mention', 'chat', 'assigned', 'reminder', 'late', 'escalation', 'move_request', 'move_decision', 'checked'));

create table public.channel_mutes (
  member_id uuid not null references public.members(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  muted_until timestamptz,                         -- null = until the person unmutes
  created_at timestamptz not null default now(),
  primary key (member_id, channel_id)
);
alter table public.channel_mutes enable row level security;
revoke all on public.channel_mutes from anon, authenticated;
grant select on public.channel_mutes to authenticated;
create policy cmu_own on public.channel_mutes for select to authenticated using (member_id = auth.uid());

create function public.mute_channel(p_channel uuid, p_minutes int default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() or not public.can_see_channel(p_channel) then raise exception 'not allowed'; end if;
  if p_minutes is not null and (p_minutes < 1 or p_minutes > 525600) then raise exception 'mute for 1 minute up to 1 year, or leave the time blank for until you unmute'; end if;
  delete from public.channel_mutes where member_id = auth.uid() and muted_until is not null and muted_until < now();   -- tidy: finished mutes
  insert into public.channel_mutes (member_id, channel_id, muted_until) values (auth.uid(), p_channel, case when p_minutes is null then null else now() + make_interval(mins => p_minutes) end)
  on conflict (member_id, channel_id) do update set muted_until = excluded.muted_until, created_at = now();
end $$;
create function public.unmute_channel(p_channel uuid) returns void language sql security definer set search_path = '' as $$
  delete from public.channel_mutes where member_id = auth.uid() and channel_id = p_channel $$;
revoke execute on function public.mute_channel(uuid, int) from public, anon;
revoke execute on function public.unmute_channel(uuid) from public, anon;
grant execute on function public.mute_channel(uuid, int) to authenticated;
grant execute on function public.unmute_channel(uuid) to authenticated;

-- New message -> one unread 'chat' notice per person per channel. Named so it fires AFTER notify_mention (triggers run in name order).
create function private.tr_chat() returns trigger language plpgsql security definer set search_path = '' as $$
declare ch text;
begin
  select name into ch from public.channels where id = new.channel_id;
  perform private.notify(array(
    select m.id from public.members m
    where m.status = 'active' and m.id is distinct from new.author_id
      and private.member_sees_channel(new.channel_id, m.id)
      and not exists (select 1 from public.channel_mutes x where x.member_id = m.id and x.channel_id = new.channel_id and (x.muted_until is null or x.muted_until > now()))
      and not exists (select 1 from public.notifications n where n.member_id = m.id and n.kind = 'chat' and n.target = 'chan:' || new.channel_id and n.read_at is null)
      and not exists (select 1 from public.notifications n where n.member_id = m.id and n.dedupe_key = 'm:' || new.id)),
    'chat', coalesce(ch, 'chat'), 'chan:' || new.channel_id);
  return new;
end $$;
revoke all on function private.tr_chat() from public, anon, authenticated;
create trigger notify_zchat after insert on public.messages for each row execute function private.tr_chat();

-- Opening the channel clears the person's chat notice for it.
create function private.tr_chat_read() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.clear_notices('chan:' || new.channel_id, array['chat'], new.member_id);
  return new;
end $$;
revoke all on function private.tr_chat_read() from public, anon, authenticated;
create trigger chat_read_clears after insert or update on public.channel_reads for each row execute function private.tr_chat_read();
