-- Undo of 4072: DSR and Finance come with Job orders and Billing again; adding to a master needs the Masters page again. Put the website back first.
set local lock_timeout = '5s';
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 4072) then raise exception '4072 has not been run. Nothing was changed.'; end if;
end $u$;
delete from public.access_grants where key in ('cfs.dsr.view', 'cfs.finance.view');
delete from public.cfs_access_presets where key in ('cfs.dsr.view', 'cfs.finance.view');
delete from public.access_catalogue where key in ('cfs.dsr.view', 'cfs.finance.view');
update public.access_catalogue set requires = 'cfs.masters.view', label = 'Masters: see and edit customers, vendors, vessels and lists' where key = 'cfs.masters.use' and company = 'fedrex';
delete from public._functions_before where migration = 4072;
notify pgrst, 'reload schema';
