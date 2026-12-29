-- Undo 4038: the nine functions as they were and no party check on an invoice. No record is changed.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4038 and signature = '(done)') then raise exception '4038 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4038 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger if exists ab_guard_invoice_party_company on public.invoices;
drop function if exists public.guard_invoice_party_company();
delete from public._functions_before where migration = 4038;
notify pgrst, 'reload schema';
