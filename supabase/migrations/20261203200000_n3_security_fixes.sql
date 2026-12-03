-- Security gate fixes before production (security-manager, 3 Dec 2026): private bell channel, no direct device inserts + host allowlist + 5-device cap,
-- forget/retention cover the notification data, trigger helpers closed.
create policy rt_notes_read on realtime.messages for select to authenticated
  using (realtime.topic() = 'notes-' || auth.uid()::text and public.me_active());

drop policy ps_own_add on public.push_subscriptions;
revoke insert on public.push_subscriptions from authenticated;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then raise exception 'not a known push service'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and member_id <> auth.uid();
  if not exists (select 1 from public.push_subscriptions where endpoint = p_endpoint)
     and (select count(*) from public.push_subscriptions where member_id = auth.uid()) >= 5 then raise exception 'too many devices'; end if;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth_key, user_agent) values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key, user_agent = excluded.user_agent;
end $$;

revoke execute on function private.tg_clear_sig(), private.tg_clear_task_closed(), private.tg_clear_on_submit(), private.tg_clear_move() from public, anon, authenticated;

create or replace function private.forget_member(p_id uuid, p_keep_submissions boolean) returns table(what text, n bigint)
language plpgsql set search_path = '' as $$
declare c bigint; e1 text; e2 text; r text;
begin
  select lower(email), lower(personal_email), role into e1, e2, r from public.members where id = p_id;
  if not found then raise exception 'no such member'; end if;
  if r = 'admin' then raise exception 'refusing to forget an admin'; end if;
  delete from private.signup_requests where email in (e1, e2);     get diagnostics c = row_count; what := 'sign-in requests'; n := c; return next;
  delete from private.signup_allowlist where email in (e1, e2);     get diagnostics c = row_count; what := 'allowlist entries'; n := c; return next;
  update public.messages set file_path = null, file_name = null where author_id = p_id and file_path is not null; get diagnostics c = row_count; what := 'chat file links removed'; n := c; return next;
  delete from public.message_reactions where member_id = p_id;      get diagnostics c = row_count; what := 'reactions'; n := c; return next;
  delete from public.channel_reads where member_id = p_id;          get diagnostics c = row_count; what := 'channel reads'; n := c; return next;
  delete from public.announcement_reads where member_id = p_id;     get diagnostics c = row_count; what := 'announcement reads'; n := c; return next;
  delete from public.announcement_views where member_id = p_id;     get diagnostics c = row_count; what := 'announcement views'; n := c; return next;
  delete from public.poll_votes where member_id = p_id;             get diagnostics c = row_count; what := 'poll votes'; n := c; return next;
  delete from public.member_profiles where member_id = p_id;        get diagnostics c = row_count; what := 'profile'; n := c; return next;
  delete from public.feedback_items where author_id = p_id;         get diagnostics c = row_count; what := 'bug reports'; n := c; return next;
  delete from public.notifications where member_id = p_id;          get diagnostics c = row_count; what := 'notifications'; n := c; return next;
  delete from public.push_subscriptions where member_id = p_id;     get diagnostics c = row_count; what := 'phone subscriptions'; n := c; return next;
  delete from public.notification_prefs where member_id = p_id;     get diagnostics c = row_count; what := 'notification settings'; n := c; return next;
  delete from public.deadline_move_requests where requester_id = p_id; get diagnostics c = row_count; what := 'deadline move requests'; n := c; return next;
  delete from private.push_enabled_log where member_id = p_id;      get diagnostics c = row_count; what := 'push log'; n := c; return next;
  delete from public.signature_requests where requester_id = p_id;  get diagnostics c = row_count; what := 'signature requests'; n := c; return next;
  delete from public.custom_emoji where created_by = p_id;          get diagnostics c = row_count; what := 'emoji'; n := c; return next;
  delete from public.task_members where member_id = p_id;          get diagnostics c = row_count; what := 'task assignments'; n := c; return next;
  delete from public.channel_members where member_id = p_id;        get diagnostics c = row_count; what := 'channel memberships'; n := c; return next;
  delete from public.group_members where member_id = p_id;          get diagnostics c = row_count; what := 'group memberships'; n := c; return next;
  update public.messages set author_id = null where author_id = p_id; get diagnostics c = row_count; what := 'messages kept, author removed'; n := c; return next;
  if p_keep_submissions then
    update public.members set name = 'Former member', email = 'forgotten-' || p_id || '@removed.invalid', personal_email = null, status = 'removed' where id = p_id;
    delete from auth.identities where user_id = p_id; delete from auth.sessions where user_id = p_id; delete from auth.mfa_factors where user_id = p_id; delete from auth.one_time_tokens where user_id = p_id; delete from auth.refresh_tokens where user_id::uuid = p_id;
    update auth.users set email = 'forgotten-' || p_id || '@removed.invalid', raw_user_meta_data = '{}'::jsonb, raw_app_meta_data = '{}'::jsonb where id = p_id;
    what := 'account scrubbed, submissions kept'; n := 1; return next;
  else
    delete from public.members where id = p_id;                    get diagnostics c = row_count; what := 'member (with submissions)'; n := c; return next;
    delete from auth.users where id = p_id;                         get diagnostics c = row_count; what := 'sign-in account'; n := c; return next;
  end if;
end $$;
revoke execute on function private.forget_member(uuid, boolean) from public, anon, authenticated;

create or replace function private.apply_retention(p_dry boolean) returns table(what text, n bigint)
language plpgsql set search_path = '' as $$
declare c bigint;
begin
  select count(*) into c from public.messages where created_at < now() - interval '2 years';
  what := 'messages'; n := c; return next; if not p_dry then delete from public.messages where created_at < now() - interval '2 years'; end if;
  select count(*) into c from public.channel_reads where last_read_at < now() - interval '1 year';
  what := 'channel reads'; n := c; return next; if not p_dry then delete from public.channel_reads where last_read_at < now() - interval '1 year'; end if;
  select count(*) into c from public.announcement_views where last_seen_at < now() - interval '1 year';
  what := 'announcement views'; n := c; return next; if not p_dry then delete from public.announcement_views where last_seen_at < now() - interval '1 year'; end if;
  select count(*) into c from public.announcement_reads where read_at < now() - interval '1 year';
  what := 'announcement reads'; n := c; return next; if not p_dry then delete from public.announcement_reads where read_at < now() - interval '1 year'; end if;
  select count(*) into c from private.signup_requests where last_seen < now() - interval '14 days';
  what := 'old sign-in requests'; n := c; return next; if not p_dry then delete from private.signup_requests where last_seen < now() - interval '14 days'; end if;
  select count(*) into c from private.signup_allowlist where expires_at < now();
  what := 'expired allowlist entries'; n := c; return next; if not p_dry then delete from private.signup_allowlist where expires_at < now(); end if;
  select count(*) into c from public.submissions where submitted_at < now() - interval '5 years';
  what := 'submissions'; n := c; return next; if not p_dry then delete from public.submissions where submitted_at < now() - interval '5 years'; end if;
  select count(*) into c from public.notifications where created_at < now() - interval '90 days';
  what := 'notifications'; n := c; return next; if not p_dry then delete from public.notifications where created_at < now() - interval '90 days'; end if;
  select count(*) into c from public.deadline_move_requests where status <> 'pending' and coalesce(decided_at, created_at) < now() - interval '1 year';
  what := 'decided move requests'; n := c; return next; if not p_dry then delete from public.deadline_move_requests where status <> 'pending' and coalesce(decided_at, created_at) < now() - interval '1 year'; end if;
end $$;
revoke execute on function private.apply_retention(boolean) from public, anon, authenticated;
