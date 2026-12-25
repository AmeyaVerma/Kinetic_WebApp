-- Undo 1940. Takes the Admin Delete for created RKS invoices away and puts the five lists back as they were.
-- invoice_delete_log is KEPT (it is the record of deletes already made); drop it by hand only if it is empty.
-- Invoices already deleted with 1940 stay deleted; restore them from Accounts > Deleted BEFORE running this, because after it the
-- restore no longer puts their receipts back or voids the credit made.

drop trigger if exists zz_rks_invoice_restored on public.invoices;
drop trigger if exists zz_guard_rks_deleted_invoice on public.invoices;
drop trigger if exists ab_guard_rks_receipt_deleted_invoice on public.invoice_receipts;
drop function if exists public.tg_rks_invoice_restored();
drop function if exists public.guard_rks_deleted_invoice();
drop function if exists public.guard_rks_receipt_deleted_invoice();
drop function if exists public.rks_admin_delete_invoice(uuid, text, text);
drop function if exists public.rks_invoice_delete_preview(uuid);
drop function if exists public._rks_invoice_steps_resync(uuid);
drop function if exists public._rks_invoice_delete_blocker(uuid);

create or replace function public._u1940(p_fn regprocedure, p_from text, p_to text) returns void
language plpgsql set search_path = public as $$
declare def text := pg_get_functiondef(p_fn);
begin
  if position(p_from in def) = 0 then return; end if;   -- not patched
  execute replace(def, p_from, p_to);
end $$;
select public._u1940('public.account_statement(uuid)'::regprocedure,
  $b$ and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$, '');
select public._u1940('public.credit_position(uuid,uuid)'::regprocedure,
  $b$ and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$, '');
select public._u1940('public.customer_credit(uuid)'::regprocedure,
  $b$ and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$, '');
select public._u1940('public.unpaid_release_invoices(uuid,uuid)'::regprocedure,
  $b$ and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$, '');
select public._u1940('public.zoho_payment_suggestions_all()'::regprocedure,
  $b$ and (i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$, '');
drop function public._u1940(regprocedure, text, text);
