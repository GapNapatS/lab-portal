-- M3c: Facebook-style news: photos in posts (private bucket 'news', folder = post id) and editing your own post.
-- Tests: tests/m3c.test.js (P1-P5, E1).

-- Can I see this post? (same rule as reading the announcement)
create function public.can_see_post(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcements x where x.id = a and public.sees_group(x.group_id)) $$;
-- Did I write this post?
create function public.wrote_post(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.announcements x where x.id = a and x.author_id = auth.uid()) $$;

-- ============ Editing: author only; title, body and audience (within where they may post); edited time stamped ============
alter table public.announcements add column edited_at timestamptz;
revoke update on public.announcements from authenticated;
grant update (title, body, group_id) on public.announcements to authenticated;
create policy ann_edit on public.announcements for update to authenticated
  using (author_id = auth.uid() and public.me_active())
  with check (author_id = auth.uid() and public.posts_to_group(group_id));
create function public.stamp_ann_edit() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.title is distinct from old.title or new.body is distinct from old.body or new.group_id is distinct from old.group_id then
    new.edited_at := now();
  end if;
  return new;
end $$;
create trigger ann_edited before update on public.announcements for each row execute function public.stamp_ann_edit();

-- ============ Photo list (order of the grid) ============
create table public.announcement_photos (
  id uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  path text not null unique,
  position int not null default 1,
  width int, height int,
  created_at timestamptz not null default now(),
  check (split_part(path, '/', 1) = announcement_id::text)
);
create index on public.announcement_photos (announcement_id, position);
alter table public.announcement_photos enable row level security;
create policy ap_read on public.announcement_photos for select to authenticated using (public.can_see_post(announcement_id));
create policy ap_add on public.announcement_photos for insert to authenticated with check (public.wrote_post(announcement_id));
create policy ap_delete on public.announcement_photos for delete to authenticated
  using (public.wrote_post(announcement_id) or public.is_admin());

-- ============ Photo files: bucket 'news', '<post id>/<file>', images only, 10 MB ============
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('news', 'news', false, 10485760, array['image/*'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['image/*'];

create policy lab_news_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'news' and public.wrote_post(public.try_uuid((storage.foldername(name))[1])));
create policy lab_news_read on storage.objects for select to authenticated
  using (bucket_id = 'news' and public.me_active() and public.can_see_post(public.try_uuid((storage.foldername(name))[1])));
create policy lab_news_delete on storage.objects for delete to authenticated
  using (bucket_id = 'news' and (public.is_admin() or public.wrote_post(public.try_uuid((storage.foldername(name))[1]))));
