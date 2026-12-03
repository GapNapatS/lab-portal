-- Security pass 2, fix 4b (3 Dec 2026, Gap): a refused sign-in leaves a REQUEST the admin can Allow (14 days) or Dismiss.
-- Refusal itself is unchanged (still 403, still no account). Logged only if Google says the email is verified and it looks like an email.
-- Cap: at most 50 NEW requests per rolling 24 h in total (one person can use many emails); past that, refused and not logged.
-- A request not seen for 14 days vanishes (hidden at once, deleted on the next refusal). Dismissed ones stay hidden but are still refused.
create table private.signup_requests (
  email text primary key check (email = lower(email) and char_length(email) <= 254),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  attempts int not null default 1,
  dismissed boolean not null default false
);
alter table private.signup_requests enable row level security;   -- no policy: only the functions below (security definer) touch it

-- returns true when the request is on the list (new or already there)
create function private.log_signup_request(addr text) returns boolean language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(addr, '')));
begin
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then return false; end if;
  delete from private.signup_requests where last_seen < now() - interval '14 days';
  update private.signup_requests set attempts = attempts + 1, last_seen = now() where email = e;
  if found then return true; end if;
  if (select count(*) from private.signup_requests where first_seen > now() - interval '24 hours') >= 50 then return false; end if;
  insert into private.signup_requests (email) values (e);
  return true;
end $$;
revoke all on function private.log_signup_request(text) from public, anon, authenticated;
grant execute on function private.log_signup_request(text) to supabase_auth_admin;

-- the hook now writes, so it is no longer "stable"; a failure to log never turns a refusal into an error or an entry
create or replace function private.before_user_created(event jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  e text := lower(btrim(coalesce(event->'user'->>'email', '')));
  verified text := lower(coalesce(event->'user'->'user_metadata'->>'email_verified', 'true'));
  logged boolean := false;
begin
  if e ~ '^[^@[:space:]]+@([a-z0-9-]+\.)*chula\.ac\.th$' then return '{}'::jsonb; end if;
  if e <> '' and verified <> 'false'
     and exists (select 1 from private.signup_allowlist a where a.email = e and a.expires_at > now()) then return '{}'::jsonb; end if;
  if e <> '' and verified <> 'false' then
    begin logged := private.log_signup_request(e); exception when others then logged := false; end;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', case when logged
    then 'The Lab Portal is invite-only. Aj Gap has been told you tried to sign in. Once he allows your email, try again.'
    else 'The Lab Portal is invite-only. Sign in with your Chula account, or ask Aj Gap to allow your email, then try again.' end));
end $$;

create function public.admin_signup_requests() returns table (email text, first_seen timestamptz, last_seen timestamptz, attempts int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query select r.email, r.first_seen, r.last_seen, r.attempts from private.signup_requests r
    where not r.dismissed and r.last_seen > now() - interval '14 days' order by r.last_seen desc;
end $$;
revoke all on function public.admin_signup_requests() from public, anon;
grant execute on function public.admin_signup_requests() to authenticated;

create function public.dismiss_signup_request(addr text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  update private.signup_requests set dismissed = true where email = lower(btrim(coalesce(addr, '')));
end $$;
revoke all on function public.dismiss_signup_request(text) from public, anon;
grant execute on function public.dismiss_signup_request(text) to authenticated;

-- Allow also clears the request
create or replace function public.allow_signup(addr text, why text default null) returns void language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(addr, '')));
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(e) > 254 then raise exception 'that does not look like an email address'; end if;
  insert into private.signup_allowlist (email, note, added_by) values (e, nullif(left(btrim(coalesce(why, '')), 200), ''), auth.uid())
    on conflict (email) do update set note = excluded.note, added_by = excluded.added_by, added_at = now(), expires_at = now() + interval '14 days';
  delete from private.signup_requests where email = e;
end $$;
