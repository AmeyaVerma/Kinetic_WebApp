-- Undo of 2910. First run 1520/1611 again for _tds_letter_in, tds_letter_status, _rks_pay_missing and rks_tax_invoice_check (they read the column).
-- The column holds the uploaded declarations, so drop it only when none is needed.
drop function if exists public.add_invoice_tds_letter(uuid, text, text, bigint, text);
-- alter table public.invoices drop column if exists tds_letter;
