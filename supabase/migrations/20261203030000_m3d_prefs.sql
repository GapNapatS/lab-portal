-- M3d: each person's own view settings (e.g. Files view), kept on their account so they follow them to any device.
-- Lives in member_profiles, which only its owner can read or write; profile_of() never returns it.
alter table public.member_profiles add column prefs jsonb not null default '{}'::jsonb check (jsonb_typeof(prefs) = 'object' and pg_column_size(prefs) < 4000);
