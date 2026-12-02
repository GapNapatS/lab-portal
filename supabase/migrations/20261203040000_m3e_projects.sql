-- M3e: the project layer (Gap, 2 Dec 2026). One model for every project: Project > Stage > Card > Part.
-- A card is a task row (parts, deadlines, submissions and the who-submitted grid unchanged) placed in a stage.
-- A course shows its stages (weeks) as a grid with Lecture / Menti / Lab columns (Exam on exam weeks);
-- a study shows its stages grouped into rough phases with progress bars.
-- Tests: tests/m3e.test.js (PJ1-PJ8).

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('course', 'study')),
  owner_id uuid references public.members(id) on delete set null,
  group_id uuid references public.groups(id) on delete set null,   -- who sees it; null = the whole lab
  colour text not null default '#0a5cff' check (colour ~ '^#[0-9a-fA-F]{6}$'),
  status text not null default 'active' check (status in ('active', 'done')),
  position int not null default 1,
  created_at timestamptz not null default now()
);

create table public.stages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  position int not null default 1,
  phase text check (char_length(phase) <= 40),                       -- studies: Idea / Design / Approval / Run / Write + share
  tag text check (char_length(tag) <= 60),                           -- Exploration, Refining, ... (from Gap's Research Landmarks)
  is_exam boolean not null default false,
  starts_on date,
  owner_id uuid references public.members(id) on delete set null,
  state text not null default 'todo' check (state in ('todo', 'now', 'done'))
);
create index on public.stages (project_id, position);

alter table public.tasks
  add column project_id uuid references public.projects(id) on delete set null,
  add column stage_id uuid references public.stages(id) on delete set null,
  add column col text check (col in ('Lecture', 'Menti', 'Lab', 'Exam')),
  add column owner_id uuid references public.members(id) on delete set null,
  add column due_at timestamptz,
  add column done_at timestamptz,
  add column done_by uuid references public.members(id) on delete set null,
  add column done_note text check (char_length(done_note) <= 4000),
  add column done_url text check (char_length(done_url) <= 2000),
  add column done_file_path text,
  add column done_file_name text;
create index on public.tasks (project_id);

-- ============ Helpers ============
create function public.can_see_project(p uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.projects pr where pr.id = p
    and (public.is_admin() or pr.owner_id = auth.uid() or pr.group_id is null or public.in_group(pr.group_id))) $$;

create function public.owns_project(p uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (public.me_active() and exists (select 1 from public.projects where id = p and owner_id = auth.uid())) $$;

-- A card in a project is on the project page for everyone who sees the project (drafts stay with the managers).
create or replace function public.can_see_task(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_manage_task(t)
      or (public.me_active() and exists (select 1 from public.tasks where id = t and status <> 'draft')
          and (public.task_assigned(t, auth.uid())
               or exists (select 1 from public.task_groups tg where tg.task_id = t and public.leads_group(tg.group_id))
               or exists (select 1 from public.tasks tk where tk.id = t and tk.project_id is not null and public.can_see_project(tk.project_id)))) $$;

-- The stage decides the project; a card cannot claim a different one.
create function public.tasks_project_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare sp uuid;
begin
  if new.stage_id is not null then
    sp := (select project_id from public.stages where id = new.stage_id);
    if new.project_id is not null and new.project_id <> sp
       and (tg_op = 'INSERT' or new.project_id is distinct from old.project_id) then
      raise exception 'that stage belongs to another project';
    end if;
    new.project_id := sp;
  end if;
  if tg_op = 'UPDATE' and auth.uid() is not null then          -- done fields change only through mark_card_done / reopen_card
    if current_setting('lab.card_done', true) is distinct from 'on' then
      new.done_at := old.done_at; new.done_by := old.done_by; new.done_note := old.done_note;
      new.done_url := old.done_url; new.done_file_path := old.done_file_path; new.done_file_name := old.done_file_name;
    end if;
  end if;
  return new;
end $$;
create trigger tasks_project_guard before insert or update on public.tasks for each row execute function public.tasks_project_guard();

-- Mark a card done WITH evidence (note, link or file). The card's owner, the project owner or an admin.
create function public.mark_card_done(card uuid, note text, url text, file_path text, file_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; boss boolean;
begin
  select * into t from public.tasks where id = card;
  if t.id is null or not public.me_active() then raise exception 'not allowed'; end if;
  boss := public.is_admin() or (t.project_id is not null and public.owns_project(t.project_id));
  if not boss and t.owner_id is distinct from auth.uid() then raise exception 'only the card''s owner can mark it done'; end if;
  note := nullif(btrim(note), ''); url := nullif(btrim(url), ''); file_path := nullif(btrim(file_path), '');
  if file_path is not null and file_path not like card::text || '/' || auth.uid()::text || '/evidence-%' then
    raise exception 'evidence file must be in your own folder for this card';
  end if;
  if not boss and note is null and url is null and file_path is null then
    raise exception 'add evidence: a note, a link or a file';
  end if;
  perform set_config('lab.card_done', 'on', true);
  update public.tasks set done_at = now(), done_by = auth.uid(), done_note = note, done_url = url,
    done_file_path = file_path, done_file_name = case when file_path is null then null else nullif(btrim(file_name), '') end
  where id = card;
  perform set_config('lab.card_done', 'off', true);
end $$;

create function public.reopen_card(card uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = card;
  if t.id is null or not public.me_active() then raise exception 'not allowed'; end if;
  if not (public.is_admin() or (t.project_id is not null and public.owns_project(t.project_id)) or t.owner_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  perform set_config('lab.card_done', 'on', true);
  update public.tasks set done_at = null, done_by = null, done_note = null, done_url = null, done_file_path = null, done_file_name = null
  where id = card;
  perform set_config('lab.card_done', 'off', true);
end $$;

revoke all on function public.mark_card_done(uuid, text, text, text, text), public.reopen_card(uuid) from public, anon;
grant execute on function public.mark_card_done(uuid, text, text, text, text), public.reopen_card(uuid) to authenticated;

-- ============ Row-level security ============
alter table public.projects enable row level security;
alter table public.stages enable row level security;
revoke all on public.projects, public.stages from anon;
grant select, insert, update, delete on public.projects, public.stages to authenticated;

create policy projects_read on public.projects for select to authenticated using (public.can_see_project(id));
create policy projects_admin on public.projects for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy stages_read on public.stages for select to authenticated using (public.can_see_project(project_id));
create policy stages_admin_insert on public.stages for insert to authenticated with check (public.is_admin());
create policy stages_admin_delete on public.stages for delete to authenticated using (public.is_admin());
create policy stages_owner_update on public.stages for update to authenticated
  using (public.owns_project(project_id)) with check (public.owns_project(project_id));

-- Evidence files sit in the submissions bucket at <card id>/<owner id>/evidence-<...>.
create policy lab_evidence_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions'
    and (storage.foldername(name))[2] = auth.uid()::text
    and storage.filename(name) like 'evidence-%'
    and exists (select 1 from public.tasks t where t.id = public.try_uuid((storage.foldername(name))[1])
                and t.project_id is not null and t.owner_id = auth.uid()));
create policy lab_evidence_read on storage.objects for select to authenticated
  using (bucket_id = 'submissions' and storage.filename(name) like 'evidence-%'
    and public.can_see_task(public.try_uuid((storage.foldername(name))[1])));
