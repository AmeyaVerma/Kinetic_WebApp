-- Undo 4019: Kinetic's Invoice items list is empty again and Zoho's sync is as before. It stops when an item is already used on an invoice, a charge or a local-charges sheet.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4019 and signature = '(done)') then raise exception '4019 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.invoice_items i where public.kl_tenant(i.tenant_id) and (exists (select 1 from public.invoice_lines l where l.item_id = i.id)
       or exists (select 1 from public.booking_charges c where c.item_id = i.id) or exists (select 1 from public.lc_charges c where c.item_id = i.id))) then
    raise exception '4019: some of these items are already used. Switch items off on the Invoice Items page instead. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4019 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public.invoice_items i where public.kl_tenant(i.tenant_id);
alter table public.invoice_items drop column left_out;
delete from public._functions_before where migration = 4019;
notify pgrst, 'reload schema';
