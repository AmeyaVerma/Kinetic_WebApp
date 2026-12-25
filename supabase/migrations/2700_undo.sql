-- Undo 2700: all three approve again. Turning the steps back on is enough for that:
--   update public.rks_invoice_approval_rules set skip_steps = '{}', updated_at = now();
-- The patched functions keep working with an empty list (they behave exactly as in 2660). To take the change out completely, re-run the
-- function bodies from 2660_rks_invoice_approvals.sql, then:
--   alter table public.rks_invoice_approval_rules drop constraint if exists rks_invoice_approval_skip_ok, drop column if exists skip_steps;
--   alter table public.rks_invoice_approvals drop column if exists skip_steps;
--   drop function if exists public._rks_appr_next(smallint[], int);
update public.rks_invoice_approval_rules set skip_steps = '{}', updated_at = now();
