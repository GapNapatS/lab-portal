-- M6: chat extras (Gap, 2 Dec 2026): pinned messages, role mentions, custom emoji for reactions, polls.
-- Tests: tests/m6.test.js. Everything writes through functions or narrow policies; nothing here widens who can see a channel.

-- ============ Pinned messages: admins and leads pin, everyone who sees the channel reads ============
alter table public.messages add column pinned_at timestamptz, add column pinned_by uuid references public.members(id) on delete set null;
create function public.set_pin(mid uuid, pin boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() or not public.can_see_message(mid) then raise exception 'not allowed'; end if;
  if not (public.is_admin() or public.is_lead_any()) then raise exception 'only admins and leads can pin'; end if;
  update public.messages set pinned_at = case when pin then now() end, pinned_by = case when pin then auth.uid() end where id = mid;
end $$;
revoke execute on function public.set_pin(uuid, boolean) from anon, public;
grant execute on function public.set_pin(uuid, boolean) to authenticated;

-- ============ Role mentions: <@&group id> (a group) or <@&admins>; everyone in that role gets the mention badge ============
create or replace function public.channel_unread() returns table (channel_id uuid, unread bigint, mentions bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(m.id), count(m.id) filter (where m.body like '%<@' || auth.uid()::text || '>%' or m.body like '%<@everyone>%'
      or exists (select 1 from public.messages o where o.id = m.reply_to and o.author_id = auth.uid())
      or exists (select 1 from public.group_members gm where gm.member_id = auth.uid() and m.body like '%<@&' || gm.group_id::text || '>%')
      or (m.body like '%<@&admins>%' and public.is_admin()))
  from public.channels c
  left join public.channel_reads r on r.channel_id = c.id and r.member_id = auth.uid()
  left join public.messages m on m.channel_id = c.id and m.author_id is distinct from auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  where public.can_see_channel(c.id)
  group by c.id $$;

-- ============ Custom emoji: a shared lab library; a reaction or message uses :name: ============
create table public.custom_emoji (
  name text primary key check (name ~ '^[a-z0-9_]{2,12}$'),
  path text not null,
  created_by uuid not null default auth.uid() references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (path like created_by::text || '/%')
);
alter table public.custom_emoji enable row level security;
revoke all on public.custom_emoji from anon;
grant select, insert, delete on public.custom_emoji to authenticated;
create policy ce_read on public.custom_emoji for select to authenticated using (public.me_active());
create policy ce_add on public.custom_emoji for insert to authenticated with check (created_by = auth.uid() and public.me_active());
create policy ce_del on public.custom_emoji for delete to authenticated using (created_by = auth.uid() or public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit) values ('emoji', 'emoji', false, 524288) on conflict (id) do nothing;
create policy lab_emoji_read on storage.objects for select to authenticated using (bucket_id = 'emoji' and public.me_active());
create policy lab_emoji_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'emoji' and public.me_active() and (storage.foldername(name))[1] = auth.uid()::text);
create policy lab_emoji_delete on storage.objects for delete to authenticated
  using (bucket_id = 'emoji' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ============ Polls: one poll rides on one chat message; votes go through functions only ============
create table public.polls (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.messages(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  multi boolean not null default false,
  anonymous boolean not null default false,
  closes_at timestamptz,
  created_by uuid not null default auth.uid() references public.members(id) on delete cascade,
  updated_at timestamptz not null default now()
);
create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 100),
  pos int not null
);
create table public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (option_id, member_id)
);
create index on public.poll_options (poll_id);
create index on public.poll_votes (poll_id);

create function public.can_see_poll(pid uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.polls p where p.id = pid and public.can_see_message(p.message_id)) $$;

alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
revoke all on public.polls, public.poll_options, public.poll_votes from anon;
revoke insert, update, delete on public.polls, public.poll_options, public.poll_votes from authenticated;
grant select on public.polls, public.poll_options, public.poll_votes to authenticated;
create policy poll_read on public.polls for select to authenticated using (public.can_see_message(message_id));
create policy popt_read on public.poll_options for select to authenticated using (public.can_see_poll(poll_id));
create policy pvote_own on public.poll_votes for select to authenticated using (member_id = auth.uid());   -- counts and names come from poll_results

create function public.create_poll(ch uuid, question text, options text[], multi boolean, anon boolean, closes timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare mid uuid; pid uuid; opts text[]; i int := 0; o text;
begin
  if auth.uid() is null or not public.me_active() or not public.can_see_channel(ch) then raise exception 'not allowed'; end if;
  question := btrim(coalesce(question, ''));
  if char_length(question) not between 1 and 300 then raise exception 'the question needs 1 to 300 characters'; end if;
  opts := array(select btrim(x) from unnest(coalesce(options, '{}')) x where btrim(x) <> '');
  if coalesce(array_length(opts, 1), 0) not between 2 and 10 then raise exception 'a poll needs 2 to 10 choices'; end if;
  if exists (select 1 from unnest(opts) x where char_length(x) > 100) then raise exception 'a choice is over 100 characters'; end if;
  if closes is not null and closes <= now() then raise exception 'the closing time must be in the future'; end if;
  insert into public.messages (channel_id, body) values (ch, '📊 ' || question) returning id into mid;
  insert into public.polls (message_id, question, multi, anonymous, closes_at, created_by) values (mid, question, coalesce(multi, false), coalesce(anon, false), closes, auth.uid()) returning id into pid;
  foreach o in array opts loop i := i + 1; insert into public.poll_options (poll_id, label, pos) values (pid, o, i); end loop;
  return mid;
end $$;

create function public.cast_vote(pid uuid, picks uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare p public.polls; n int;
begin
  if auth.uid() is null or not public.me_active() or not public.can_see_poll(pid) then raise exception 'not allowed'; end if;
  select * into p from public.polls where id = pid;
  if p.closes_at is not null and p.closes_at <= now() then raise exception 'this poll is closed'; end if;
  picks := array(select distinct x from unnest(coalesce(picks, '{}')) x);
  select count(*) into n from public.poll_options where poll_id = pid and id = any(picks);
  if n <> coalesce(array_length(picks, 1), 0) then raise exception 'that choice is not in this poll'; end if;
  if not p.multi and n > 1 then raise exception 'this poll takes one choice'; end if;
  delete from public.poll_votes where poll_id = pid and member_id = auth.uid();
  insert into public.poll_votes (poll_id, option_id, member_id) select pid, x, auth.uid() from unnest(picks) x;
  update public.polls set updated_at = now() where id = pid;   -- this UPDATE is what wakes open chats (Realtime) to refetch the bars
end $$;

create function public.close_poll(pid uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() or not public.can_see_poll(pid) then raise exception 'not allowed'; end if;
  update public.polls set closes_at = now(), updated_at = now() where id = pid and (created_by = auth.uid() or public.is_admin());
  if not found then raise exception 'only the poll maker or an admin can close it'; end if;
end $$;

create function public.poll_results(pid uuid) returns table (option_id uuid, votes bigint, voters uuid[])
language sql stable security definer set search_path = '' as $$
  select o.id, count(v.member_id), case when p.anonymous then null else coalesce(array_agg(v.member_id) filter (where v.member_id is not null), '{}') end
  from public.polls p join public.poll_options o on o.poll_id = p.id left join public.poll_votes v on v.option_id = o.id
  where p.id = pid and public.can_see_poll(pid)
  group by o.id, o.pos, p.anonymous order by o.pos $$;

revoke execute on function public.create_poll(uuid, text, text[], boolean, boolean, timestamptz), public.cast_vote(uuid, uuid[]), public.close_poll(uuid),
  public.poll_results(uuid), public.can_see_poll(uuid) from anon, public;
grant execute on function public.create_poll(uuid, text, text[], boolean, boolean, timestamptz), public.cast_vote(uuid, uuid[]), public.close_poll(uuid),
  public.poll_results(uuid), public.can_see_poll(uuid) to authenticated;

alter publication supabase_realtime add table public.polls;
