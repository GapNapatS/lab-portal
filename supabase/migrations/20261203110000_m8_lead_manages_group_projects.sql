-- M8 (Gap, 3 Dec 2026): a group's lead manages every card in her own group's projects (e.g. Ploy, AOMI lead, adds Yanida herself).
-- Before: a lead managed only tasks she created herself. Lab-wide projects (group_id null) stay admin-only.
create or replace function public.can_manage_task(t uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or (public.is_lead_any() and exists (select 1 from public.tasks where id = t and created_by = auth.uid()))
      or exists (select 1 from public.tasks tk join public.projects p on p.id = tk.project_id
                 where tk.id = t and p.group_id is not null and public.leads_group(p.group_id)) $$;
