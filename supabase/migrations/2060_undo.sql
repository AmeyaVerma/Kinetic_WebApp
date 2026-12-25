-- Undo 2060: removes Make Receipt's numbering. Receipt numbers already given are lost with the table.
drop function if exists public.rks_make_receipt(uuid);
drop function if exists public._rks_receipt_blocker(uuid);
drop table if exists public.invoice_receipt_docs;
