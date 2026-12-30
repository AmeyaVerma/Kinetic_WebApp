-- Undo of 4055. No booking or document is changed.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4055) then raise exception '4055 has not been run. Nothing was changed.'; end if; end $u$;
delete from public.rks_check_rules where code = 'm_bl_terms';
drop function public._rks_mng_terms(uuid, date), public.bl_terms_check(uuid), public._bl_terms(uuid, uuid);
delete from public._functions_before where migration = 4055;
notify pgrst, 'reload schema';
