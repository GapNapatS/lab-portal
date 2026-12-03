-- The 5-minute reminder job runs inside Supabase (pg_cron -> Edge Function notify-cron), so no database password has to live on GitHub.
create extension if not exists pg_cron;

create function private.kick_cron() returns void language plpgsql security definer set search_path = '' as $$
declare u text; s text;
begin
  select replace(value, '/send-push', '/notify-cron') into u from private.push_config where key = 'url';
  select value into s from private.push_config where key = 'secret';
  if u is null or s is null then return; end if;           -- push not set up on this database: nothing to do
  perform net.http_post(url := u, body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-push-secret', s), timeout_milliseconds := 20000);
exception when others then null;
end $$;
revoke execute on function private.kick_cron() from public, anon, authenticated;

select cron.schedule('notify-cron', '*/5 * * * *', 'select private.kick_cron()');
