-- Row 20 (Gap, 3 Dec 2026): the Getting-started checklist. A card at the top of My tasks for every active member except the people Gap exempts (himself).
-- NOT a task: no project, deadline, late flag or grid row, so none of the task or notification code ever sees it.
-- Five steps: profile, hello, practice, file, phone. profile / hello / phone tick themselves when the database can SEE them being done;
-- practice / file are recorded by the page; every step can also be ticked by the member ("I did it"). The phone step can be skipped (shown to admins as skipped).
-- Admins read anyone's progress through getting_started(member); a member reads only their own. Tests: tests/gs.test.js.
-- ADDITIVE ONLY: nothing existing is changed, so the previous site release keeps working on this schema.

create table private.onboarding_exempt (member_id uuid primary key);   -- filled by scripts/setup_onboarding.js (Gap), never by members

create table public.onboarding_steps (
  member_id uuid not null references public.members(id) on delete cascade,
  step text not null check (step in ('profile', 'hello', 'practice', 'file', 'phone')),
  how text not null check (how in ('self', 'auto', 'skipped')),
  note text check (char_length(note) <= 500),                     -- the practice text only; admins are shown the tick and the date, never this text
  done_at timestamptz not null default now(),
  primary key (member_id, step),
  check (how <> 'skipped' or step = 'phone'),
  check (note is null or step = 'practice')
);
alter table public.onboarding_steps enable row level security;
revoke all on public.onboarding_steps from anon, authenticated;
grant select on public.onboarding_steps to authenticated;       -- writes go only through mark_getting_started() below
create policy os_read on public.onboarding_steps for select to authenticated using ((member_id = auth.uid() and public.me_active()) or public.is_admin());

-- One step, once. A second press changes nothing (the first record stays the true one).
create function public.mark_getting_started(p_step text, p_how text default 'self', p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  if p_step not in ('profile', 'hello', 'practice', 'file', 'phone') then raise exception 'unknown step'; end if;
  if p_how not in ('self', 'auto', 'skipped') then raise exception 'unknown kind'; end if;
  if p_how = 'skipped' and p_step <> 'phone' then raise exception 'only the phone step can be skipped'; end if;
  if p_step = 'practice' then
    if n is null then raise exception 'write a short text first'; end if;
    if char_length(n) > 500 then raise exception 'keep it under 500 characters'; end if;
  else n := null; end if;
  if exists (select 1 from private.onboarding_exempt where member_id = auth.uid()) then return; end if;
  insert into public.onboarding_steps (member_id, step, how, note) values (auth.uid(), p_step, p_how, n) on conflict (member_id, step) do nothing;
end $$;
revoke execute on function public.mark_getting_started(text, text, text) from public, anon;
grant execute on function public.mark_getting_started(text, text, text) to authenticated;

-- The checklist as the card (and the admin's profile card) shows it. Steps the database can see are computed, so they cannot be faked and
-- tick the moment the member does the thing, however the member did it.
create function public.getting_started(p_member uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m uuid := coalesce(p_member, auth.uid()); me boolean; out jsonb := '[]'::jsonb; k text; seen boolean; seen_at timestamptz; rec public.onboarding_steps; st text; hw text; wh timestamptz; nt text; fin boolean := true;
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  if m <> auth.uid() and not public.is_admin() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.members where id = m and status = 'active') or exists (select 1 from private.onboarding_exempt where member_id = m) then
    return jsonb_build_object('eligible', false);
  end if;
  me := (m = auth.uid());
  foreach k in array array['profile', 'hello', 'practice', 'file', 'phone'] loop
    select * into rec from public.onboarding_steps where member_id = m and step = k;
    seen_at := case k
      when 'profile' then (select p.updated_at from public.member_profiles p where p.member_id = m and (coalesce(btrim(p.first_name), '') <> '' or coalesce(btrim(p.last_name), '') <> '' or coalesce(btrim(p.nickname), '') <> ''
                                  or coalesce(btrim(p.phone), '') <> '' or coalesce(btrim(p.pronouns), '') <> '' or coalesce(btrim(p.about), '') <> '' or p.photo_path is not null))
      when 'hello' then (select min(x.created_at) from public.messages x join public.channels c on c.id = x.channel_id where x.author_id = m and c.group_id is null and lower(c.name) = 'general')
      when 'phone' then (select min(s.created_at) from public.push_subscriptions s where s.member_id = m)
      else null end;
    seen := seen_at is not null;
    if seen then st := 'done'; hw := 'auto'; wh := seen_at;
    elsif rec.member_id is not null and rec.how = 'skipped' then st := 'skipped'; hw := 'skipped'; wh := rec.done_at;
    elsif rec.member_id is not null then st := 'done'; hw := rec.how; wh := rec.done_at;
    else st := 'todo'; hw := null; wh := null; end if;
    nt := case when me and k = 'practice' then rec.note else null end;
    if st = 'todo' then fin := false; end if;
    out := out || jsonb_build_array(jsonb_build_object('step', k, 'state', st, 'how', hw, 'at', wh, 'note', nt));
  end loop;
  return jsonb_build_object('eligible', true, 'finished', fin, 'steps', out);
end $$;
revoke execute on function public.getting_started(uuid) from public, anon;
grant execute on function public.getting_started(uuid) to authenticated;
