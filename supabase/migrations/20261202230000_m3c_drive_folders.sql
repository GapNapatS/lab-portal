-- M3c step 4: Files like Google Drive. Drives = Whole lab (group_id null) + one per group; folders nest inside a drive.
-- Admin works anywhere, a group's lead inside that group's drive, members read. Tests: tests/m3c.test.js D1-D4.

create table public.library_folders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  group_id uuid references public.groups(id) on delete cascade,
  parent_id uuid references public.library_folders(id) on delete restrict,
  created_by uuid default auth.uid() references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.library_folders (group_id, parent_id);

-- a sub-folder belongs to its parent's drive; no folder may sit inside itself or its own child
create function public.folders_guard() returns trigger language plpgsql set search_path = '' as $$
declare p uuid;
begin
  new.name := btrim(new.name);
  if new.parent_id is not null then
    new.group_id := (select group_id from public.library_folders where id = new.parent_id);
    if tg_op = 'UPDATE' then
      p := new.parent_id;
      while p is not null loop
        if p = new.id then raise exception 'a folder cannot go inside itself'; end if;
        p := (select parent_id from public.library_folders where id = p);
      end loop;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.group_id is distinct from old.group_id then raise exception 'folders stay in their drive'; end if;
  return new;
end $$;
create trigger folders_guard before insert or update on public.library_folders for each row execute function public.folders_guard();

alter table public.library_folders enable row level security;
create policy lf_read on public.library_folders for select to authenticated using (public.sees_group(group_id));
create policy lf_add on public.library_folders for insert to authenticated with check (public.posts_to_group(group_id));
create policy lf_edit on public.library_folders for update to authenticated
  using (public.posts_to_group(group_id)) with check (public.posts_to_group(group_id));
create policy lf_delete on public.library_folders for delete to authenticated using (public.posts_to_group(group_id));

-- files: optional folder (none = top of the drive); folder must be in the file's drive; drive never changes by editing
alter table public.library_files add column folder_id uuid references public.library_folders(id) on delete restrict;
create function public.lib_file_folder_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.group_id is distinct from old.group_id then raise exception 'files stay in their drive (Claude moves across drives)'; end if;
  if new.folder_id is not null and (select group_id from public.library_folders where id = new.folder_id) is distinct from new.group_id then
    raise exception 'that folder is in another drive';
  end if;
  return new;
end $$;
create trigger lib_file_folder_guard before insert or update on public.library_files for each row execute function public.lib_file_folder_guard();
create policy lib_edit on public.library_files for update to authenticated
  using (public.posts_to_group(group_id)) with check (public.posts_to_group(group_id));
