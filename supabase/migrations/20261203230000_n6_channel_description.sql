-- Each chat channel can carry a short description (Gap, 3 Dec): what the channel is for. Additive, so the old site keeps working.
alter table public.channels add column if not exists description text check (description is null or char_length(description) <= 300);

-- Admins and the leads of a channel's own group can change the description (and nothing else about the channel).
create or replace function public.set_channel_description(p_channel uuid, p_desc text) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  if not public.me_active() then raise exception 'not allowed'; end if;
  select group_id into g from public.channels where id = p_channel;
  if not found then raise exception 'no such channel'; end if;
  if not (public.is_admin() or (g is not null and public.leads_group(g))) then raise exception 'not allowed'; end if;
  update public.channels set description = nullif(btrim(p_desc), '') where id = p_channel;
end $$;
revoke all on function public.set_channel_description(uuid, text) from public, anon;
grant execute on function public.set_channel_description(uuid, text) to authenticated;
