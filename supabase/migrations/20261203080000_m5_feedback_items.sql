-- Bugs and suggestions as a to-do list (Gap, 2 Dec 2026): people in the group add items; nobody ticks them in the app.
-- The AI ticks them (as the admin account, through scripts/feedback.js) and writes what was done.
create table public.feedback_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  kind text not null default 'bug' check (kind in ('bug', 'suggestion')),
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'open' check (status in ('open', 'done')),
  resolution text check (char_length(resolution) <= 4000),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status = 'open' or (resolution is not null and char_length(resolution) > 0))
);
alter table public.feedback_items enable row level security;
create policy fb_read on public.feedback_items for select using (public.sees_group(group_id));
create policy fb_add on public.feedback_items for insert with check (
  author_id = auth.uid() and status = 'open' and resolution is null and public.sees_group(group_id) and group_id is not null);
create policy fb_admin_update on public.feedback_items for update using (public.is_admin()) with check (public.is_admin());
create policy fb_delete on public.feedback_items for delete using (public.is_admin() or (author_id = auth.uid() and status = 'open'));
grant select, insert, update, delete on public.feedback_items to authenticated;
