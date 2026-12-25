-- Undo 3240: additional local invoices become plain local ones; the longer list in save_invoice and the step names are harmless without them.
update public.invoices set bill_type = 'local' where bill_type = 'additional_local';
alter table public.invoices drop constraint invoices_bill_type_check, add constraint invoices_bill_type_check check (bill_type = any (array['freight', 'local']));
