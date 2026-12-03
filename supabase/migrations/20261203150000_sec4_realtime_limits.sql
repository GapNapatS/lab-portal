-- Security pass 2 (3 Dec 2026), fixes 7 and 8.
-- Fix 7: private Realtime. Policies on realtime.messages decide who may join and send on each topic; then the dashboard's
-- "Allow public access" is switched off (Gap, last). Topics in the app: 'lab-online' (presence), 'typing:<channel id>' (broadcast), 'chat-live' (database changes).
create policy rt_lab_online_read  on realtime.messages for select to authenticated
  using (realtime.topic() = 'lab-online' and extension = 'presence' and public.me_active());
create policy rt_lab_online_write on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'lab-online' and extension = 'presence' and public.me_active());
create policy rt_typing_read  on realtime.messages for select to authenticated
  using (extension = 'broadcast' and realtime.topic() like 'typing:%' and public.can_see_channel(public.try_uuid(substr(realtime.topic(), 8))));
create policy rt_typing_write on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and realtime.topic() like 'typing:%' and public.can_see_channel(public.try_uuid(substr(realtime.topic(), 8))));
create policy rt_chat_live_read on realtime.messages for select to authenticated
  using (realtime.topic() = 'chat-live' and public.me_active());

-- Fix 8a: bucket rules. Image buckets take real image types only ('image/*' lets SVG in); signatures take PDF and PNG only; emoji are small.
-- The three document buckets (chat, library, submissions) stay open until Gap picks a list (it would block odd formats).
update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/gif', 'image/webp'] where id in ('news', 'avatars', 'emoji');
update storage.buckets set file_size_limit = 262144 where id = 'emoji';
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/png'] where id = 'signatures';

-- Fix 8b: storage quota per member (100 MB) and for the whole lab (850 MB of the free 1 GB); admins exempt. Counts files already stored.
create or replace function public.storage_bytes(who uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum((metadata->>'size')::bigint), 0)::bigint from storage.objects
  where public.me_active() and (who is null or owner_id = who::text) and (who is null or who = auth.uid() or public.is_admin()) $$;
revoke execute on function public.storage_bytes(uuid) from public, anon;
grant  execute on function public.storage_bytes(uuid) to authenticated;
create policy lab_quota on storage.objects as restrictive for insert to authenticated
  with check (public.is_admin() or (public.storage_bytes(auth.uid()) < 100 * 1024 * 1024 and public.storage_bytes(null) < 850 * 1024 * 1024));

-- Fix 8c: chat files had no delete policy, so a removed message left its file behind. The uploader (or an admin) may delete it.
create policy lab_chat_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and (owner_id = auth.uid()::text or public.is_admin()));

-- Fix 8d: flood limits (admins and server scripts exempt).
create index if not exists messages_author_created_idx on public.messages (author_id, created_at desc);
create or replace function public.rate_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare n int; lim int := tg_argv[0]::int; win interval := tg_argv[1]::interval; col text := tg_argv[2];
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  new.created_at := now();   -- the server's clock, so a member cannot back-date rows to dodge the limit
  execute format('select count(*) from %I.%I where %I = $1 and created_at > now() - $2', tg_table_schema, tg_table_name, col) into n using auth.uid(), win;
  if n >= lim then raise exception 'Slow down: limit is % per %', lim, win; end if;
  return new;
end $$;
revoke execute on function public.rate_guard() from public, anon, authenticated;
create trigger messages_rate  before insert on public.messages          for each row execute function public.rate_guard('20', '1 minute', 'author_id');
create trigger reactions_rate before insert on public.message_reactions for each row execute function public.rate_guard('60', '1 minute', 'member_id');
create trigger feedback_rate  before insert on public.feedback_items    for each row execute function public.rate_guard('10', '1 hour', 'author_id');
create trigger emoji_rate     before insert on public.custom_emoji      for each row execute function public.rate_guard('10', '1 day', 'created_by');
