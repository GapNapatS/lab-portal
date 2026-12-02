-- M4 (Gap, 2 Dec 2026): chat part 2 + signature requests.
-- Chat: @everyone (admin only) counts as a mention for everyone who can see the channel. Tests: tests/m4.test.js EV1-EV2.
-- Signatures: a member uploads a PDF to be signed; it queues for the admin; the admin returns the signed file. Tests: SG1-SG6.

create function public.m4_everyone_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.body, '') like '%<@everyone>%' and not public.is_admin() then
    raise exception '@everyone is for admins only';
  end if;
  return new;
end $$;
create trigger m4_everyone_guard before insert or update of body on public.messages for each row execute function public.m4_everyone_guard();

create or replace function public.channel_unread() returns table (channel_id uuid, unread bigint, mentions bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(m.id), count(m.id) filter (where m.body like '%<@' || auth.uid()::text || '>%' or m.body like '%<@everyone>%'
      or exists (select 1 from public.messages o where o.id = m.reply_to and o.author_id = auth.uid()))
  from public.channels c
  left join public.channel_reads r on r.channel_id = c.id and r.member_id = auth.uid()
  left join public.messages m on m.channel_id = c.id and m.author_id is distinct from auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  where public.can_see_channel(c.id)
  group by c.id $$;

-- ============ Signature requests ============
create table public.signature_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.members(id) on delete cascade default auth.uid(),
  title text not null check (char_length(title) between 1 and 160),
  note text check (char_length(note) <= 2000),
  file_path text not null,
  file_name text not null,
  status text not null default 'pending' check (status in ('pending', 'signed', 'declined')),
  signed_path text,
  signed_name text,
  signed_at timestamptz,
  reply text check (char_length(reply) <= 2000),
  created_at timestamptz not null default now(),
  check (file_path like requester_id::text || '/%'),
  check (status <> 'signed' or (signed_path is not null and signed_path like requester_id::text || '/%'))
);
create index on public.signature_requests (status, created_at);
alter table public.signature_requests enable row level security;
revoke all on public.signature_requests from anon;
grant select, insert, update, delete on public.signature_requests to authenticated;

create policy sg_read on public.signature_requests for select to authenticated using (public.is_admin() or (requester_id = auth.uid() and public.me_active()));
create policy sg_add on public.signature_requests for insert to authenticated
  with check (public.me_active() and requester_id = auth.uid() and status = 'pending' and signed_path is null and signed_at is null and reply is null);
create policy sg_admin_update on public.signature_requests for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sg_withdraw on public.signature_requests for delete to authenticated using (public.is_admin() or (requester_id = auth.uid() and status <> 'signed'));

-- private bucket: <requester id>/<request id>/<file>; the first folder 'admin' holds the admin's own signature image
insert into storage.buckets (id, name, public, file_size_limit) values ('signatures', 'signatures', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;
create policy lab_sig_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'signatures' and (public.is_admin() or (public.me_active() and (storage.foldername(name))[1] = auth.uid()::text)));
create policy lab_sig_read on storage.objects for select to authenticated
  using (bucket_id = 'signatures' and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text));
create policy lab_sig_delete on storage.objects for delete to authenticated
  using (bucket_id = 'signatures' and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text));
