-- ev1 (Gap, 3-4 Dec 2026): a Schedule page of meetings and events. Only the people invited see an event (named people, whole groups, or the whole lab).
-- Tests: tests/ev1.test.js (EV1-EV6). ADDITIVE ONLY (three new tables). Creating: admin and leads (only an admin may invite the whole lab).
-- "Add to my calendar" is built in the browser from the event (Google / Outlook link or an .ics file): nothing here talks to any calendar.
create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  starts_at timestamptz not null,
  ends_at timestamptz,
  location text check (char_length(location) <= 200),
  link text check (link is null or (link ~* '^https?://' and char_length(link) <= 500)),
  notes text check (char_length(notes) <= 2000),
  everyone boolean not null default false,
  created_by uuid not null default auth.uid() references public.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index on public.events (starts_at);
create table public.event_members (
  event_id uuid not null references public.events(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (event_id, member_id)
);
create table public.event_groups (
  event_id uuid not null references public.events(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  primary key (event_id, group_id)
);

create function public.can_see_event(e uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and exists (select 1 from public.events v where v.id = e and (
    public.is_admin() or v.created_by = auth.uid() or v.everyone
    or exists (select 1 from public.event_members em where em.event_id = v.id and em.member_id = auth.uid())
    or exists (select 1 from public.event_groups eg join public.group_members gm on gm.group_id = eg.group_id where eg.event_id = v.id and gm.member_id = auth.uid()))) $$;
create function public.can_manage_event(e uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.me_active() and (public.is_admin() or exists (select 1 from public.events v where v.id = e and v.created_by = auth.uid())) $$;
revoke execute on function public.can_see_event(uuid) from public, anon;
revoke execute on function public.can_manage_event(uuid) from public, anon;
grant execute on function public.can_see_event(uuid) to authenticated;
grant execute on function public.can_manage_event(uuid) to authenticated;

alter table public.events enable row level security;
alter table public.event_members enable row level security;
alter table public.event_groups enable row level security;
revoke all on public.events, public.event_members, public.event_groups from anon, authenticated;
grant select, delete on public.events, public.event_members, public.event_groups to authenticated;
grant insert (title, starts_at, ends_at, location, link, notes, everyone, created_by) on public.events to authenticated;
grant update (title, starts_at, ends_at, location, link, notes, everyone) on public.events to authenticated;
grant insert on public.event_members, public.event_groups to authenticated;

create policy ev_read on public.events for select to authenticated using (public.me_active() and (created_by = auth.uid() or public.can_see_event(id)));   -- own row directly: a function cannot see a row inserted by the same statement (RETURNING)
create policy ev_add on public.events for insert to authenticated with check (
  created_by = auth.uid() and public.me_active() and (public.is_admin() or public.is_lead_any()) and (not everyone or public.is_admin()));
create policy ev_edit on public.events for update to authenticated using (public.can_manage_event(id))
  with check (public.can_manage_event(id) and (not everyone or public.is_admin()));
create policy ev_delete on public.events for delete to authenticated using (public.can_manage_event(id));
create policy evm_read on public.event_members for select to authenticated using (public.can_see_event(event_id));
create policy evm_add on public.event_members for insert to authenticated with check (public.can_manage_event(event_id));
create policy evm_delete on public.event_members for delete to authenticated using (public.can_manage_event(event_id));
create policy evg_read on public.event_groups for select to authenticated using (public.can_see_event(event_id));
create policy evg_add on public.event_groups for insert to authenticated with check (public.can_manage_event(event_id));
create policy evg_delete on public.event_groups for delete to authenticated using (public.can_manage_event(event_id));

-- a lead cannot fill the page with events: 20 an hour (admins exempt inside rate_guard)
create trigger events_rate before insert on public.events for each row execute function public.rate_guard('20', '1 hour', 'created_by');
