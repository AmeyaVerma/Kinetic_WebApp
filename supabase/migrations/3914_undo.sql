-- Undo 3914: the nine functions and the four default days as they were. Dates corrected, invoices cancelled and advances made meanwhile stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3914 and signature = '(done)') then raise exception '3914 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3914 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_invoice_cancelled on public.cfs_invoices;
drop function public.cfs_invoice_cancelled();
drop function public._cfs_free_days(uuid, date, text, text);
drop function public._cfs_no_key(text);
alter table public.cfs_containers drop column date_reason;
alter table public.cfs_tariffs alter column start_date set default current_date;
alter table public.cfs_invoices alter column invoice_date set default current_date;
alter table public.cfs_bills alter column bill_date set default current_date;
alter table public.cfs_notes alter column note_date set default current_date;
delete from public._functions_before where migration = 3914;
