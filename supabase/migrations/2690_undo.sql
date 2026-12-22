-- Undo 2690: only a save of the invoice itself sends it back for approval again.
drop trigger if exists zz_rks_invoice_approval_line_changed on public.invoice_lines;
drop function if exists public.tg_rks_invoice_approval_line_changed(), public._rks_appr_recheck(uuid);
