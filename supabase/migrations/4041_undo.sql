-- Undo 4041: the Agents and Parties lists count freight bookings only again. The website works with or without it. No data is touched.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4041 and signature = '(done)') then raise exception '4041 is not there. Nothing was changed.'; end if; end $u$;
drop function if exists public.kl_nvocc_master_counts();
delete from public._functions_before where migration = 4041;
notify pgrst, 'reload schema';
