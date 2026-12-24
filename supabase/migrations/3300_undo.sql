-- Undo 3300: the two doors to Paid open again.
drop trigger if exists zz_guard_invoice_paid on public.invoices;
drop function if exists public.guard_invoice_paid();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.unpaid_release_invoices(uuid,uuid)', $b$i.zoho_invoice_number, case when (select public.can_read_invoices()) or public.kl_tenant(i.tenant_id) and (select public.kl_sees_amounts()) then i.grand_total end, i.currency from$b$, $a$i.zoho_invoice_number, i.grand_total, i.currency from$a$],
    array['public.apply_approved_payment()', $b$    returning document_request_id into v_doc;
    perform set_config('app.paid_fn', '', true);
$b$, $a$    returning document_request_id into v_doc;
$a$],
    array['public.apply_approved_payment()', $b$    perform set_config('app.paid_fn', '1', true); -- 3300: an approver agreed
    update public.invoices
       set paid_at $b$, $a$    update public.invoices
       set paid_at $a$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $b$    returning document_request_id into v_doc;
    perform set_config('app.paid_fn', '', true);
$b$, $a$    returning document_request_id into v_doc;
$a$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $b$  if v_direct then
    perform set_config('app.paid_fn', '1', true); -- 3300
    update public.invoices$b$, $a$  if v_direct then
    update public.invoices$a$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $b$  if public.ff_rks_invoice(v_inv.tenant_id, v_inv.booking_id) and not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then
    raise exception 'Only Finance and Admin record payments.' using errcode = 'insufficient_privilege'; -- 3300
  end if;
  if p_amount is null or round(p_amount, 2)$b$, $a$  if p_amount is null or round(p_amount, 2)$a$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $b$  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
  if public._rks_tenant(public.auth_tenant_id()) then raise exception 'Record the payment with Paid on the invoice.' using errcode = 'insufficient_privilege'; end if; -- 3300
$b$, $a$  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if position(e[2] in d) = 0 then raise exception 'undo 3300: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
