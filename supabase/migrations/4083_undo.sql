-- Undo of 4083. Every profit figure goes back to the rule before it (a booking with all its invoices in, by its first tax invoice). No saved data is touched.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4083) then raise exception '4083 has not been run. Nothing was changed.'; end if;
  drop function public._kl_nv_profit_all(uuid, uuid);
  alter function public._kl_nv_book_all(uuid, uuid) rename to _kl_nv_profit_all;
  for r in select * from public._functions_before where migration = 4083 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.company_figures(date), public.booking_profit_parts(uuid), public._book_profit(uuid, uuid), public._ff_local_bills(uuid), public._book_closed_on(uuid);
delete from public._functions_before where migration = 4083;
notify pgrst, 'reload schema';
