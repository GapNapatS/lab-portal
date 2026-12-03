-- Security pass 2, fix 4 (3 Dec 2026, Gap): invite-only sign-up, enforced by the server.
-- Supabase Auth runs private.before_user_created() BEFORE it creates an account. Any Chula address passes; any other address (a personal
-- Gmail) passes only with an unexpired entry the admin added (14 days). Everyone else is refused and never gets an account or a pending row.
-- Default is DENY. The hook is switched on by Gap in Authentication > Hooks > Before User Created (type Postgres, schema private).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.signup_allowlist (
  email text primary key check (email = lower(email) and char_length(email) <= 254),
  note text check (char_length(note) <= 200),
  added_by uuid,
  added_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);
alter table private.signup_allowlist enable row level security;
create policy auth_admin_reads on private.signup_allowlist for select to supabase_auth_admin using (true);

create function private.before_user_created(event jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  e text := lower(btrim(coalesce(event->'user'->>'email', '')));
  verified text := lower(coalesce(event->'user'->'user_metadata'->>'email_verified', 'true'));
begin
  if e ~ '^[^@[:space:]]+@([a-z0-9-]+\.)*chula\.ac\.th$' then return '{}'::jsonb; end if;     -- any Chula address, student.chula.ac.th included
  if e <> '' and verified <> 'false'
     and exists (select 1 from private.signup_allowlist a where a.email = e and a.expires_at > now()) then return '{}'::jsonb; end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'The Lab Portal is invite-only. Sign in with your Chula account, or ask Aj Gap to allow your email, then try again.'));
end $$;
revoke all on function private.before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;
grant select on private.signup_allowlist to supabase_auth_admin;

-- The admin adds a personal email from the Admin tab; the entry lasts 14 days and adding again renews it.
create function public.allow_signup(addr text, why text default null) returns void language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(addr, '')));
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then raise exception 'that does not look like an email address'; end if;
  insert into private.signup_allowlist (email, note, added_by) values (e, nullif(left(btrim(coalesce(why, '')), 200), ''), auth.uid())
    on conflict (email) do update set note = excluded.note, added_by = excluded.added_by, added_at = now(), expires_at = now() + interval '14 days';
end $$;
revoke all on function public.allow_signup(text, text) from public, anon;
grant execute on function public.allow_signup(text, text) to authenticated;
