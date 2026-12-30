-- Undo of 4056. Files and invoices are not changed; which invoice each checked file was for is dropped.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4056) then raise exception '4056 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4056 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._tds_late(uuid, uuid, uuid, uuid), public._tds_invoice_in(uuid), public._tds_letter_against(text, text, uuid, uuid, uuid, uuid, uuid), public._tds_amounts(text), public._tds_near(numeric[], numeric, numeric), public._tds_date_on(text, date);
drop index public.tds_letter_checks_for;
alter table public.tds_letter_checks drop column for_invoices, drop column read;
delete from public._functions_before where migration = 4056;
notify pgrst, 'reload schema';
