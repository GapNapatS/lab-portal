-- M3d Settings: optional profile per member, each field with its own "who can see this" level (me < admins < groups < lab).
-- The display name ("what should we call you") is members.name; it is shown to the lab (member_list), the member changes it with set_my_name().

create function public.vis_ok(v jsonb) returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(v) = 'object' and not exists (select 1 from jsonb_each_text(v) as e(k, val)
    where e.k not in ('first_name','last_name','nickname','phone','pronouns','about') or e.val not in ('me','admins','groups','lab')) $$;

create table public.member_profiles (
  member_id uuid primary key references public.members(id) on delete cascade,
  first_name text check (char_length(first_name) <= 60),
  last_name text check (char_length(last_name) <= 60),
  nickname text check (char_length(nickname) <= 40),
  phone text check (char_length(phone) <= 30),
  pronouns text check (char_length(pronouns) <= 30),
  about text check (char_length(about) <= 300),
  photo_path text,
  vis jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  check (public.vis_ok(vis))
);
alter table public.member_profiles enable row level security;
revoke all on public.member_profiles from anon;
-- only the owner touches the table directly; everyone else reads through profile_of() so the chosen level is applied
create policy mp_own_read on public.member_profiles for select to authenticated using (member_id = auth.uid() and public.me_active());
create policy mp_own_add on public.member_profiles for insert to authenticated with check (member_id = auth.uid() and public.me_active());
create policy mp_own_edit on public.member_profiles for update to authenticated using (member_id = auth.uid() and public.me_active()) with check (member_id = auth.uid());
create policy mp_own_delete on public.member_profiles for delete to authenticated using (member_id = auth.uid());

create function public.profile_of(target uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.member_profiles; out jsonb := '{}'::jsonb; f text; lvl text; ok boolean;
begin
  if auth.uid() is null or not public.me_active() then return '{}'::jsonb; end if;
  select * into p from public.member_profiles where member_id = target;
  if not found then return '{}'::jsonb; end if;
  if p.photo_path is not null then out := out || jsonb_build_object('photo_path', p.photo_path); end if;   -- the avatar is shown to the whole lab, like Discord's
  foreach f in array array['first_name','last_name','nickname','phone','pronouns','about'] loop
    lvl := coalesce(p.vis ->> f, 'me');
    ok := target = auth.uid()
       or (lvl in ('admins','groups','lab') and public.is_admin())
       or (lvl in ('groups','lab') and public.shares_group(target))
       or (lvl = 'lab');
    if ok and to_jsonb(p) ->> f is not null then out := out || jsonb_build_object(f, to_jsonb(p) ->> f); end if;
  end loop;
  return out;
end $$;
revoke execute on function public.profile_of(uuid) from anon, public;
grant execute on function public.profile_of(uuid) to authenticated;

create function public.set_my_name(new_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  new_name := btrim(coalesce(new_name, ''));
  if char_length(new_name) not between 1 and 80 then raise exception 'name must be 1-80 characters'; end if;
  update public.members set name = new_name where id = auth.uid();
end $$;
revoke execute on function public.set_my_name(text) from anon, public;
grant execute on function public.set_my_name(text) to authenticated;

-- ============ Profile photos: bucket 'avatars', '<member id>/<file>', images only, 300 KB ============
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 307200, array['image/*'])
on conflict (id) do update set public = false, file_size_limit = 307200, allowed_mime_types = array['image/*'];
create policy lab_avatar_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.me_active() and (storage.foldername(name))[1] = auth.uid()::text);
create policy lab_avatar_read on storage.objects for select to authenticated using (bucket_id = 'avatars' and public.me_active());
create policy lab_avatar_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
