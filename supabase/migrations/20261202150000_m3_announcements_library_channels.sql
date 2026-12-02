-- M3: announcements, shared files library, channels + messages (live), with row-level security.
-- Tests: tests/m3.test.js. Helpers (me_active, is_admin, leads_group, in_group, try_uuid) come from M2.

-- Can I see something addressed to group g (null = whole lab)?
create function public.sees_group(g uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and (g is null or public.is_admin() or public.in_group(g)) $$;
-- Can I post to group g (null = whole lab)? Admin anywhere; a lead only to a group they lead.
create function public.posts_to_group(g uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (g is not null and public.leads_group(g)) $$;

-- ============ Announcements ============
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 20000),
  group_id uuid references public.groups(id) on delete cascade,
  author_id uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.announcements (created_at desc);

-- ============ Shared files library: path = 'lab/<file>' (whole lab) or '<group_id>/<file>' ============
create table public.library_files (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  note text check (char_length(note) <= 2000),
  file_path text not null,
  file_name text not null,
  file_size bigint,
  group_id uuid references public.groups(id) on delete cascade,
  uploaded_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  check (file_path like coalesce(group_id::text, 'lab') || '/%')
);

-- ============ Channels and messages ============
create table public.channels (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 40),
  group_id uuid references public.groups(id) on delete cascade,   -- null = whole lab
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);

create function public.can_see_channel(ch uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.channels c where c.id = ch and public.sees_group(c.group_id)) $$;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  author_id uuid references public.members(id) on delete set null,
  body text check (char_length(body) <= 4000),
  file_path text,
  file_name text,
  created_at timestamptz not null default now(),
  check (coalesce(btrim(body), '') <> '' or file_path is not null)
);
create index on public.messages (channel_id, created_at desc);

-- ============ Server-set fields ============
create function public.m3_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.created_at := now();
    if tg_table_name = 'announcements' then new.author_id := auth.uid();
    elsif tg_table_name = 'library_files' then new.uploaded_by := auth.uid();
    elsif tg_table_name = 'channels' then new.created_by := auth.uid();
    elsif tg_table_name = 'messages' then
      new.author_id := auth.uid();
      if new.file_path is not null and new.file_path not like new.channel_id::text || '/' || auth.uid()::text || '/%' then
        raise exception 'file must be in your own folder for this channel';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger announcements_guard before insert on public.announcements for each row execute function public.m3_guard();
create trigger library_guard before insert on public.library_files for each row execute function public.m3_guard();
create trigger channels_guard before insert on public.channels for each row execute function public.m3_guard();
create trigger messages_guard before insert on public.messages for each row execute function public.m3_guard();

-- ============ Row-level security ============
alter table public.announcements enable row level security;
alter table public.library_files enable row level security;
alter table public.channels enable row level security;
alter table public.messages enable row level security;
revoke all on public.announcements, public.library_files, public.channels, public.messages from anon;
revoke update on public.messages from authenticated;   -- messages are never edited

create policy ann_read on public.announcements for select to authenticated using (public.sees_group(group_id));
create policy ann_post on public.announcements for insert to authenticated with check (public.posts_to_group(group_id));
create policy ann_delete on public.announcements for delete to authenticated using (public.is_admin() or author_id = auth.uid());

create policy lib_read on public.library_files for select to authenticated using (public.sees_group(group_id));
create policy lib_add on public.library_files for insert to authenticated with check (public.posts_to_group(group_id));
create policy lib_delete on public.library_files for delete to authenticated
  using (public.is_admin() or (uploaded_by = auth.uid() and public.posts_to_group(group_id)));

create policy ch_read on public.channels for select to authenticated using (public.sees_group(group_id));
create policy ch_admin on public.channels for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy msg_read on public.messages for select to authenticated using (public.can_see_channel(channel_id));
create policy msg_post on public.messages for insert to authenticated
  with check (author_id = auth.uid() and public.me_active() and public.can_see_channel(channel_id));
create policy msg_delete on public.messages for delete to authenticated using (public.is_admin() or author_id = auth.uid());

-- Live updates: Realtime sends a new message only to subscribers whose read policy allows it.
alter publication supabase_realtime add table public.messages;

-- ============ Files: two private buckets, 20 MB cap ============
insert into storage.buckets (id, name, public, file_size_limit) values
  ('library', 'library', false, 20971520), ('chat', 'chat', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

-- library: first folder 'lab' (whole lab) or a group id
create policy lab_library_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'library' and case when (storage.foldername(name))[1] = 'lab' then public.is_admin()
    else public.try_uuid((storage.foldername(name))[1]) is not null and public.posts_to_group(public.try_uuid((storage.foldername(name))[1])) end);
create policy lab_library_read on storage.objects for select to authenticated
  using (bucket_id = 'library' and case when (storage.foldername(name))[1] = 'lab' then public.me_active()
    else public.try_uuid((storage.foldername(name))[1]) is not null and public.sees_group(public.try_uuid((storage.foldername(name))[1])) end);
create policy lab_library_delete on storage.objects for delete to authenticated
  using (bucket_id = 'library' and (public.is_admin() or owner_id = auth.uid()::text));

-- chat: <channel_id>/<member_id>/<file>
create policy lab_chat_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and (storage.foldername(name))[2] = auth.uid()::text and public.me_active()
    and public.can_see_channel(public.try_uuid((storage.foldername(name))[1])));
create policy lab_chat_read on storage.objects for select to authenticated
  using (bucket_id = 'chat' and public.can_see_channel(public.try_uuid((storage.foldername(name))[1])));
