-- Takes back 4094: the charge follows the certificate only, as 4064 left it.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4094) then raise exception '4094 is not on this database. Nothing was changed.'; end if;
  for r in select * from public._functions_before where migration = 4094 and signature <> '(done)' loop execute r.body; end loop;
end $g$;
drop function public._cert_freight(uuid, uuid, uuid);
drop function public._cert_out(public.invoices);
delete from public._functions_before where migration = 4094;
notify pgrst, 'reload schema';
