-- M3b: Facebook-style news (AI label, email switch, Read button, admin-only "seen")
-- and Discord-style chat slice 1 (replies, reactions, edit, unread + mention counts). Tests: tests/m3b.test.js.

-- ============ News ============
alter table public.announcements
  add column ai_written boolean not null default false,      -- site prints "Written by AI, approved by Aj Gap."
  add column email_on_post boolean not null default true;    -- read by the M4 mailer

-- The Read button: public to everyone who can see the post.
create table public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, member_id)
);
alter table public.announcement_reads enable row level security;
revoke all on public.announcement_reads from anon;
revoke update on public.announcement_reads from authenticated;
create policy ar_read on public.announcement_reads for select to authenticated
  using (exists (select 1 from public.announcements a where a.id = announcement_id));   -- ann_read decides
create policy ar_add on public.announcement_reads for insert to authenticated
  with check (member_id = auth.uid() and public.me_active()
    and exists (select 1 from public.announcements a where a.id = announcement_id));
create policy ar_undo on public.announcement_reads for delete to authenticated using (member_id = auth.uid());

-- "Seen": recorded silently when a post is on screen; only the admin can read it (Gap, 2026-12-02).
create table public.announcement_views (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (announcement_id, member_id)
);
alter table public.announcement_views enable row level security;
revoke all on public.announcement_views from anon;
revoke insert, update, delete on public.announcement_views from authenticated;
create policy av_admin on public.announcement_views for select to authenticated using (public.is_admin());

create function public.mark_seen(ids uuid[]) returns void language sql security definer set search_path = '' as $$
  insert into public.announcement_views (announcement_id, member_id)
  select a.id, auth.uid() from public.announcements a
  where a.id = any(ids) and auth.uid() is not null and not public.is_admin() and public.sees_group(a.group_id)
  on conflict (announcement_id, member_id) do update set last_seen_at = now() $$;
revoke execute on function public.mark_seen(uuid[]) from anon, public;
grant execute on function public.mark_seen(uuid[]) to authenticated;

-- ============ Chat: replies and edits ============
alter table public.messages
  add column reply_to uuid references public.messages(id) on delete set null,
  add column edited_at timestamptz;

create function public.m3b_msg_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and (tg_op = 'INSERT' or new.reply_to is distinct from old.reply_to)
     and not exists (select 1 from public.messages m where m.id = new.reply_to and m.channel_id = new.channel_id) then
    raise exception 'a reply must point to a message in the same channel';
  end if;
  if tg_op = 'UPDATE' then
    if new.body is distinct from old.body then new.edited_at := now(); end if;
  end if;
  return new;
end $$;
create trigger messages_m3b_guard before insert or update on public.messages for each row execute function public.m3b_msg_guard();

grant update (body) on public.messages to authenticated;    -- text only; channel, author, file stay fixed
create policy msg_edit on public.messages for update to authenticated
  using (author_id = auth.uid() and public.me_active()) with check (author_id = auth.uid());

-- ============ Chat: reactions ============
create function public.can_see_message(mid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m where m.id = mid and public.can_see_channel(m.channel_id)) $$;

create table public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, member_id, emoji)
);
alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from anon;
revoke update on public.message_reactions from authenticated;
create policy rx_read on public.message_reactions for select to authenticated using (public.can_see_message(message_id));
create policy rx_add on public.message_reactions for insert to authenticated
  with check (member_id = auth.uid() and public.me_active() and public.can_see_message(message_id));
create policy rx_remove on public.message_reactions for delete to authenticated using (member_id = auth.uid());

-- ============ Chat: unread markers and mentions (<@member id> in the text, as Discord stores them) ============
create table public.channel_reads (
  channel_id uuid not null references public.channels(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (channel_id, member_id)
);
alter table public.channel_reads enable row level security;
revoke all on public.channel_reads from anon;
revoke insert, update, delete on public.channel_reads from authenticated;
create policy cr_own on public.channel_reads for select to authenticated using (member_id = auth.uid());

create function public.mark_channel_read(ch uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.channel_reads (channel_id, member_id)
  select ch, auth.uid() where auth.uid() is not null and public.can_see_channel(ch)
  on conflict (channel_id, member_id) do update set last_read_at = now() $$;

create function public.channel_unread() returns table (channel_id uuid, unread bigint, mentions bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(m.id), count(m.id) filter (where m.body like '%<@' || auth.uid()::text || '>%')
  from public.channels c
  left join public.channel_reads r on r.channel_id = c.id and r.member_id = auth.uid()
  left join public.messages m on m.channel_id = c.id and m.author_id is distinct from auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  where public.sees_group(c.group_id)
  group by c.id $$;
revoke execute on function public.mark_channel_read(uuid), public.channel_unread(), public.can_see_message(uuid) from anon, public;
grant execute on function public.mark_channel_read(uuid), public.channel_unread(), public.can_see_message(uuid) to authenticated;

-- Live: edits/deletes of messages and reactions reach open chats (Realtime applies the read policies).
alter publication supabase_realtime add table public.message_reactions;
