-- M3c (Gap 2 Dec): chat sidebar sections, e.g. Lab / Courses / Projects. Display only: who sees a channel is still
-- decided by its group (channels of groups you are not in are simply absent). Only the admin edits channels (ch_admin).
-- Test: tests/m3c.test.js K1.
alter table public.channels add column category text not null default 'Lab' check (char_length(btrim(category)) between 1 and 40);
