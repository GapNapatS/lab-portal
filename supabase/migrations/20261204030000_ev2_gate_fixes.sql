-- ev2 (security gate on v1.1, 4 Dec 2026): fixes the gate asked for before the production push. ADDITIVE ONLY (functions re-created, one policy tightened).
-- (1) forgetting a person also removes their chat mutes, event invitations and the events they created; past events are kept one year.
-- (2) a lead may invite only groups they lead (admins any group); the whole-lab option stays admin-only.
-- (3) private.notify wakes the push sender only when it really wrote a notice (every chat message used to wake it, even with nobody to tell).
-- Tests: tests/ev1.test.js EV7-EV9, tests/cm1.test.js CM11, tests/sec5 style forget test in ev1.test.js.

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
  delete from public.channel_mutes where member_id = p_id;         get diagnostics c = row_count; what := 'chat mutes'; n := c; return next;
  delete from public.event_members where member_id = p_id;         get diagnostics c = row_count; what := 'event invitations'; n := c; return next;
  delete from public.events where created_by = p_id;                get diagnostics c = row_count; what := 'events they created'; n := c; return next;
  delete from public.channel_reads where member_id = p_id;          get diagnostics c = row_count; what := 'channel reads'; n := c; return next;
  delete from public.announcement_reads where member_id = p_id;     get diagnostics c = row_count; what := 'announcement reads'; n := c; return next;
  delete from public.announcement_views where member_id = p_id;     get diagnostics c = row_count; what := 'announcement views'; n := c; return next;
  delete from public.poll_votes where member_id = p_id;             get diagnostics c = row_count; what := 'poll votes'; n := c; return next;
  delete from public.member_profiles where member_id = p_id;        get diagnostics c = row_count; what := 'profile'; n := c; return next;
  delete from public.onboarding_steps where member_id = p_id;       get diagnostics c = row_count; what := 'getting-started checklist'; n := c; return next;
  delete from private.onboarding_exempt where member_id = p_id;     get diagnostics c = row_count; what := 'checklist exemption'; n := c; return next;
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
  select count(*) into c from public.events where coalesce(ends_at, starts_at) < now() - interval '1 year';
  what := 'past events'; n := c; return next; if not p_dry then delete from public.events where coalesce(ends_at, starts_at) < now() - interval '1 year'; end if;
end $$;
revoke execute on function private.apply_retention(boolean) from public, anon, authenticated;

drop policy evg_add on public.event_groups;
create policy evg_add on public.event_groups for insert to authenticated with check (public.can_manage_event(event_id) and (public.is_admin() or public.leads_group(group_id)));

create or replace function private.notify(p_members uuid[], p_kind text, p_title text, p_target text, p_dedupe text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c bigint;
begin
  insert into public.notifications (member_id, kind, title, target, dedupe_key)
  select m.id, p_kind, left(p_title, 160), p_target, p_dedupe from public.members m where m.id = any(p_members) and m.status = 'active'
  on conflict (member_id, dedupe_key) do nothing;
  get diagnostics c = row_count;
  if c > 0 then perform private.kick_push(); end if;
end $$;
