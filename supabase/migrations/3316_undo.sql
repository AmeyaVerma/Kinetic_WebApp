drop trigger if exists zz_issued_copy_po on public.invoices;
drop function if exists public.tg_issued_copy_po();
drop function if exists public.issued_invoice_keep(uuid, text, jsonb);
drop policy if exists "issued invoices save" on storage.objects;
drop function if exists public._issued_copy_may_save(text);
-- the saved PDFs, their bucket, the reading policy and public.issued_invoice_copies stay: they are records
