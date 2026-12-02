-- M3b fix (reviewer, Discord check): a reply to your message counts as a mention, as Discord pings the person replied to.
-- Tests: tests/m3b.test.js D4, D6.
create or replace function public.channel_unread() returns table (channel_id uuid, unread bigint, mentions bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(m.id), count(m.id) filter (where m.body like '%<@' || auth.uid()::text || '>%'
      or exists (select 1 from public.messages o where o.id = m.reply_to and o.author_id = auth.uid()))
  from public.channels c
  left join public.channel_reads r on r.channel_id = c.id and r.member_id = auth.uid()
  left join public.messages m on m.channel_id = c.id and m.author_id is distinct from auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  where public.sees_group(c.group_id)
  group by c.id $$;
