-- Channel names are unique per group, not across the whole lab (Gap, 2 Dec 2026):
-- the Beta testing group and the lab can each have a "general".
alter table public.channels drop constraint channels_name_key;
create unique index channels_name_per_group on public.channels (name, coalesce(group_id, '00000000-0000-0000-0000-000000000000'::uuid));
