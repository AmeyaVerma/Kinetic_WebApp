-- Undo 2710: only the person named for a step may decide it. Switching it off is enough:
update public.rks_invoice_approval_rules set admins_may_approve = false, updated_at = now();
