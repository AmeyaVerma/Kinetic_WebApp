-- Undo of 4058: nobody has the MD view switch.
set local lock_timeout = '5s';
alter table public.memberships drop column if exists md_switch;
delete from public._functions_before where migration = 4058;
notify pgrst, 'reload schema';
