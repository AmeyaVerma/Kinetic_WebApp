-- Undo of 2930: no pre-approval. Run 2840 again afterwards for rks_invoice_approval_decide, _rks_appr_json and rks_invoice_approval_count.
drop function if exists public.rks_invoice_pre_approve(uuid, boolean, text, text);
update public.rks_invoice_approvals set pre_approved_at = null, pre_approved_by = null, pre_comment = null where status = 'Waiting';
