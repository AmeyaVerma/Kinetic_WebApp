-- Undo 3673: the two types go. Detention and repair invoices made meanwhile lose their type and are read by their lines again, as before.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3673 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3673;
drop trigger if exists ab_invoice_one_freight on public.invoices;
create trigger ab_invoice_one_freight before update of bill_type, ff_shipment_id, booking_id, deleted_at, cancelled_at, status on public.invoices for each row execute function public.tg_invoice_one_freight();
drop function if exists public._same_customer(public.invoices, public.invoices);
do $b$ begin perform set_config('app.erp_invoice_fn', '1', true); update public.invoices set bill_type = null where bill_type in ('detention', 'repair'); perform set_config('app.erp_invoice_fn', '', true); end $b$;
alter table public.invoices drop constraint if exists invoices_bill_type_check;
alter table public.invoices add constraint invoices_bill_type_check check (bill_type = any (array['freight', 'local', 'additional_local']));
notify pgrst, 'reload schema';
