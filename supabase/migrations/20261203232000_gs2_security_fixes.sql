-- Row 20 security gate fixes (3 Dec 2026, security-manager: SHIP AFTER FIXES). Additive on top of gs1.
-- 1. Admins read progress ONLY through getting_started() (which hides the practice sentence); no direct table read for them.
-- 2. forget_member also clears the checklist rows and the exemption (the keep-submissions path keeps the members row, so no cascade fires).
-- 3. A member may record 'auto' only for the file step (the page's own observation); the portal's own auto ticks are computed, never stored.

drop policy os_read on public.onboarding_steps;
create policy os_read on public.onboarding_steps for select to authenticated using (member_id = auth.uid() and public.me_active());

alter table private.onboarding_exempt add constraint onboarding_exempt_member_fk foreign key (member_id) references public.members(id) on delete cascade;

create or replace function public.mark_getting_started(p_step text, p_how text default 'self', p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not public.me_active() then raise exception 'not allowed'; end if;
  if p_step not in ('profile', 'hello', 'practice', 'file', 'phone') then raise exception 'unknown step'; end if;
  if p_how not in ('self', 'auto', 'skipped') then raise exception 'unknown kind'; end if;
  if p_how = 'skipped' and p_step <> 'phone' then raise exception 'only the phone step can be skipped'; end if;
  if p_how = 'auto' and p_step <> 'file' then raise exception 'only the file step can be recorded as automatic'; end if;
  if p_step = 'practice' then
    if n is null then raise exception 'write a short text first'; end if;
    if char_length(n) > 500 then raise exception 'keep it under 500 characters'; end if;
  else n := null; end if;
  if exists (select 1 from private.onboarding_exempt where member_id = auth.uid()) then return; end if;
  insert into public.onboarding_steps (member_id, step, how, note) values (auth.uid(), p_step, p_how, n) on conflict (member_id, step) do nothing;
end $$;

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
