-- Undo of 2880. Run 2850 and 2870 again afterwards for purchase_docs_list(uuid, uuid), purchase_doc_add, purchase_doc_pay and the approval trigger.
-- The old checks can only come back once no purchase is without a booking and no 'purchase' or 'refund' link is left.
drop function if exists public.purchase_docs_list(uuid, uuid, uuid, boolean);
drop function if exists public.purchase_doc_sales(uuid, text);
drop function if exists public.purchase_doc_connect(uuid, uuid);
drop function if exists public.invoice_payment_state(uuid);
drop function if exists public.invoice_payment_lines(uuid, text);
drop function if exists public.invoice_payment_link(uuid, text, numeric);
alter table public.bank_txn_links drop constraint if exists bank_txn_links_out_check;
