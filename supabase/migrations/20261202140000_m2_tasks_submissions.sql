-- M2: members (join + approve), groups with leads, tasks with parts, submissions, private file storage,
-- the who-submitted grid, and a keep-alive ping. Every access rule lives here as row-level security.
-- Tests: tests/access.test.js (one test per behaviour-table row).

-- ============ Tables ============
create table public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null check (char_length(name) between 1 and 80),
  personal_email text check (personal_email is null or personal_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default 'member' check (role in ('admin', 'member')),
  status text not null default 'pending' check (status in ('pending', 'active', 'removed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  is_lead boolean not null default false,
  primary key (group_id, member_id)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  brief text check (char_length(brief) <= 20000),
  brief_url text,
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  mode text not null default 'individual' check (mode in ('individual', 'group')),
  assign_all boolean not null default false,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.task_groups (
  task_id uuid not null references public.tasks(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  primary key (task_id, group_id)
);

create table public.task_members (
  task_id uuid not null references public.tasks(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (task_id, member_id)
);

create table public.task_parts (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  deadline timestamptz not null,
  position int not null default 1
);
create index on public.task_parts (task_id);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.task_parts(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  submitted_at timestamptz not null default now(),
  text text check (char_length(text) <= 20000),
  file_path text,
  file_name text,
  file_size bigint,
  check (coalesce(btrim(text), '') <> '' or file_path is not null)
);
create index on public.submissions (part_id, member_id, submitted_at desc);
create index on public.submissions (task_id);

-- ============ Helpers (security definer: they read past the rules, so the rules can call them) ============
create function public.me_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where id = auth.uid() and status = 'active') $$;

create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where id = auth.uid() and status = 'active' and role = 'admin') $$;

create function public.leads_group(g uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.group_members where group_id = g and member_id = auth.uid() and is_lead) $$;

create function public.is_lead_any() returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.group_members where member_id = auth.uid() and is_lead) $$;

create function public.in_group(g uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.group_members where group_id = g and member_id = auth.uid()) $$;

-- Is task t assigned to member m? (whole lab, by name, or through a group)
create function public.task_assigned(t uuid, m uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tasks where id = t and assign_all)
      or exists (select 1 from public.task_members where task_id = t and member_id = m)
      or exists (select 1 from public.task_groups tg join public.group_members gm on gm.group_id = tg.group_id
                 where tg.task_id = t and gm.member_id = m) $$;

-- Admin edits everything; a lead edits only the tasks they made.
create function public.can_manage_task(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or (public.is_lead_any() and exists (select 1 from public.tasks where id = t and created_by = auth.uid())) $$;

create function public.can_see_task(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_manage_task(t)
      or (public.me_active() and exists (select 1 from public.tasks where id = t and status <> 'draft')
          and (public.task_assigned(t, auth.uid())
               or exists (select 1 from public.task_groups tg where tg.task_id = t and public.leads_group(tg.group_id)))) $$;

create function public.can_submit(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.tasks where id = t and status = 'open')
     and public.task_assigned(t, auth.uid()) $$;

-- B4/B5/L1: own work; group mates on group-shared tasks; leads for members of groups they lead; admin all.
create function public.can_view_submission(t uuid, owner uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and (
       public.is_admin()
    or owner = auth.uid()
    or (public.can_see_task(t) and exists (select 1 from public.group_members gm
          where gm.member_id = owner and public.leads_group(gm.group_id)))
    or exists (select 1 from public.tasks tk join public.task_groups tg on tg.task_id = tk.id
               join public.group_members a on a.group_id = tg.group_id and a.member_id = auth.uid()
               join public.group_members b on b.group_id = tg.group_id and b.member_id = owner
               where tk.id = t and tk.mode = 'group' and tk.status <> 'draft')) $$;

create function public.shares_group(other uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
         where a.member_id = auth.uid() and b.member_id = other) $$;

create function public.try_uuid(s text) returns uuid language plpgsql immutable set search_path = '' as $$
begin return s::uuid; exception when others then return null; end $$;

-- ============ Triggers: fields the browser must not choose ============
create function public.members_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.name := regexp_replace(btrim(new.name), '\s+', ' ', 'g');
  new.personal_email := nullif(lower(btrim(new.personal_email)), '');
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then           -- R1: a join request is always member/pending with the real sign-in email
      new.id := auth.uid();
      new.email := (select lower(email) from auth.users where id = auth.uid());
      new.role := 'member'; new.status := 'pending'; new.decided_at := null; new.created_at := now();
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then new.decided_at := now(); end if;
  return new;
end $$;
create trigger members_guard before insert or update on public.members for each row execute function public.members_guard();

create function public.tasks_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now();
    else new.created_by := old.created_by; new.created_at := old.created_at; end if;
  end if;
  return new;
end $$;
create trigger tasks_guard before insert or update on public.tasks for each row execute function public.tasks_guard();

create function public.submissions_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.task_id := (select task_id from public.task_parts where id = new.part_id);
  if auth.uid() is not null then       -- B9/B11: owner and time come from the server
    new.member_id := auth.uid();
    new.submitted_at := now();
  end if;
  if new.file_path is not null and new.file_path not like new.task_id::text || '/' || new.member_id::text || '/%' then
    raise exception 'file must be in your own folder for this task';
  end if;
  return new;
end $$;
create trigger submissions_guard before insert on public.submissions for each row execute function public.submissions_guard();

-- ============ Row-level security ============
alter table public.members enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.tasks enable row level security;
alter table public.task_groups enable row level security;
alter table public.task_members enable row level security;
alter table public.task_parts enable row level security;
alter table public.submissions enable row level security;

revoke all on public.members, public.groups, public.group_members, public.tasks, public.task_groups,
  public.task_members, public.task_parts, public.submissions from anon;

-- members: personal email is never readable through the table (admin uses admin_roster()).
revoke select, update on public.members from authenticated;
grant select (id, email, name, role, status, created_at, decided_at) on public.members to authenticated;
grant update (name, role, status) on public.members to authenticated;
create policy members_read on public.members for select to authenticated
  using (id = auth.uid() or public.is_admin() or (status = 'active' and public.shares_group(id)));
create policy members_join on public.members for insert to authenticated
  with check (id = auth.uid());
create policy members_admin_update on public.members for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy members_admin_delete on public.members for delete to authenticated using (public.is_admin());

create policy groups_read on public.groups for select to authenticated using (public.me_active());
create policy groups_admin on public.groups for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy gm_read on public.group_members for select to authenticated
  using (public.is_admin() or member_id = auth.uid() or public.in_group(group_id));
create policy gm_admin on public.group_members for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- (created_by is checked on the row itself: a function cannot see a row the same statement is inserting)
create policy tasks_read on public.tasks for select to authenticated
  using (public.can_see_task(id) or (created_by = auth.uid() and public.is_lead_any()));
create policy tasks_create on public.tasks for insert to authenticated
  with check (public.is_admin() or (public.is_lead_any() and not assign_all));
create policy tasks_edit on public.tasks for update to authenticated
  using (public.can_manage_task(id)) with check (public.is_admin() or not assign_all);
create policy tasks_delete on public.tasks for delete to authenticated using (public.can_manage_task(id));

create policy tg_read on public.task_groups for select to authenticated using (public.can_see_task(task_id));
create policy tg_write on public.task_groups for insert to authenticated
  with check (public.can_manage_task(task_id) and (public.is_admin() or public.leads_group(group_id)));
create policy tg_delete on public.task_groups for delete to authenticated using (public.can_manage_task(task_id));

create policy tm_read on public.task_members for select to authenticated
  using (member_id = auth.uid() or public.can_manage_task(task_id));
create policy tm_write on public.task_members for insert to authenticated
  with check (public.can_manage_task(task_id) and (public.is_admin() or exists (
    select 1 from public.group_members gm where gm.member_id = task_members.member_id and public.leads_group(gm.group_id))));
create policy tm_delete on public.task_members for delete to authenticated using (public.can_manage_task(task_id));

create policy parts_read on public.task_parts for select to authenticated using (public.can_see_task(task_id));
create policy parts_write on public.task_parts for all to authenticated
  using (public.can_manage_task(task_id)) with check (public.can_manage_task(task_id));

-- submissions: insert only; no edits (versions are kept); admin may delete.
create policy subs_read on public.submissions for select to authenticated using (public.can_view_submission(task_id, member_id));
create policy subs_insert on public.submissions for insert to authenticated
  with check (member_id = auth.uid() and public.can_submit(task_id));
create policy subs_admin_delete on public.submissions for delete to authenticated using (public.is_admin());

-- ============ Admin roster (the only way to read personal emails) ============
create function public.admin_roster() returns table (id uuid, email text, name text, personal_email text, role text,
  status text, created_at timestamptz, groups text) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query select m.id, m.email, m.name, m.personal_email, m.role, m.status, m.created_at,
    (select string_agg(g.name || case when gm.is_lead then ' (lead)' else '' end, ', ' order by g.name)
       from public.group_members gm join public.groups g on g.id = gm.group_id where gm.member_id = m.id)
  from public.members m order by m.status, m.name;
end $$;

-- ============ B13: the who-submitted grid ============
create function public.who_submitted() returns table (task_id uuid, task_title text, part_id uuid, part_title text,
  deadline timestamptz, member_id uuid, member_name text, status text, submission_id uuid, submitted_at timestamptz, versions int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare admin boolean := public.is_admin();
begin
  if not admin and not public.is_lead_any() then raise exception 'not allowed'; end if;
  return query
  with ms as (
    select m.id, m.name from public.members m
    where m.status = 'active' and m.role <> 'admin'
      and (admin or exists (select 1 from public.group_members gm where gm.member_id = m.id and public.leads_group(gm.group_id)))
  ), ps as (
    select t.id as tid, t.title as ttitle, p.id as pid, p.title as ptitle, p.deadline, p.position, t.created_at
    from public.tasks t join public.task_parts p on p.task_id = t.id
    where t.status <> 'draft' and (admin or public.can_see_task(t.id))
  ), latest as (
    select distinct on (s.part_id, s.member_id) s.part_id, s.member_id, s.id, s.submitted_at,
      count(*) over (partition by s.part_id, s.member_id)::int as n
    from public.submissions s order by s.part_id, s.member_id, s.submitted_at desc
  )
  select ps.tid, ps.ttitle, ps.pid, ps.ptitle, ps.deadline, ms.id, ms.name,
    case when not public.task_assigned(ps.tid, ms.id) then 'not-assigned'
         when l.id is not null then case when l.submitted_at > ps.deadline then 'late' else 'on-time' end
         when now() > ps.deadline then 'missing' else 'pending' end,
    l.id, l.submitted_at, coalesce(l.n, 0)
  from ps cross join ms
  left join latest l on l.part_id = ps.pid and l.member_id = ms.id
  order by ps.created_at, ps.position, ms.name;
end $$;

-- ============ Keep-alive (free plan pauses after 7 idle days) ============
create function public.ping() returns int language sql stable set search_path = '' as $$ select 1 $$;
grant execute on function public.ping() to anon;

-- ============ Files: private bucket, 20 MB cap (B12); path = <task_id>/<member_id>/<file> ============
insert into storage.buckets (id, name, public, file_size_limit)
values ('submissions', 'submissions', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

create policy lab_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions'
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.can_submit(public.try_uuid((storage.foldername(name))[1])));
create policy lab_files_read on storage.objects for select to authenticated
  using (bucket_id = 'submissions'
    and public.can_view_submission(public.try_uuid((storage.foldername(name))[1]), public.try_uuid((storage.foldername(name))[2])));
create policy lab_files_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'submissions' and public.is_admin());
