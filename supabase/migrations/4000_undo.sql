-- Undo 4000. My Views leaves the screens by itself once the table is gone. Everyone's saved views are kept in my_views_kept_4000, which no session can read.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create table if not exists public.my_views_kept_4000 as table public.my_views;
alter table public.my_views_kept_4000 enable row level security;
revoke all on table public.my_views_kept_4000 from public, anon, authenticated;
drop table if exists public.my_views;
drop function if exists public.my_views_guard();
delete from public._functions_before where migration = 4000;
notify pgrst, 'reload schema';
