-- M7 (Files row 14, step 4): Trash with restore. Deleting from the Files tab only stamps deleted_at; the app hides stamped rows,
-- shows them in Trash, and an admin's visit purges what has sat there over 30 days. Same people who may edit may delete and restore.
-- Tests: tests/m7.test.js.
alter table public.library_files add column deleted_at timestamptz, add column deleted_by uuid references public.members(id) on delete set null;
alter table public.library_folders add column deleted_at timestamptz, add column deleted_by uuid references public.members(id) on delete set null;
create index on public.library_files (deleted_at) where deleted_at is not null;
create index on public.library_folders (deleted_at) where deleted_at is not null;

-- whoever stamps a deletion is recorded by the database, not trusted from the app; restoring clears both
create function public.lib_trash_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.deleted_at is distinct from old.deleted_at then
    if new.deleted_at is null then new.deleted_by := null;
    else new.deleted_at := now(); new.deleted_by := auth.uid(); end if;
  else new.deleted_by := old.deleted_by; end if;
  return new;
end $$;
create trigger lib_files_trash before update on public.library_files for each row execute function public.lib_trash_stamp();
create trigger lib_folders_trash before update on public.library_folders for each row execute function public.lib_trash_stamp();
