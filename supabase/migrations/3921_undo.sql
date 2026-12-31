-- Undo of 3921: tariffs can be saved without a customer again. Links already made stay (run 3921_links_undo.sql for those). Put the website back first.
set local lock_timeout = '5s';
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)') then raise exception '3921 has not been run. Nothing was changed.'; end if;
end $u$;
drop trigger if exists cfs_tariffs_needs_customer on public.cfs_tariffs;
drop function if exists public.cfs_tariff_needs_customer();
drop function if exists public.cfs_link_tariff(uuid, uuid);
delete from public._functions_before where migration = 3921;
notify pgrst, 'reload schema';
