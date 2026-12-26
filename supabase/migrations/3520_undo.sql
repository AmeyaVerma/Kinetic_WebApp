-- Undo 3520: Kinetic counts credit notes, round-offs and deleted invoices the old way again, and the older "mark paid by request" opens.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_kl_document_fee_paid on public.invoice_receipts;
drop function if exists public.tg_kl_document_fee_paid();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.document_release_blocked_reason(uuid)', $a$i.document_request_id = v_req.id and (i.paid_at is not null
    or public.kl_tenant(i.tenant_id) and i.deleted_at is null and coalesce(i.grand_total, i.total_inr, 0) > 0 and public._invoice_balance(i.id) <= 0.005)) into v_paid; -- 3520: a proforma is paid by its payments$a$, $b$i.document_request_id = v_req.id and i.paid_at is not null) into v_paid;$b$],
    array['public.guard_invoice_paid()', $a$not public._rks_pay_rules(new.tenant_id)$a$, $b$not public._rks_tenant(new.tenant_id)$b$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$if public._rks_pay_rules(public.auth_tenant_id()) then$a$, $b$if public._rks_tenant(public.auth_tenant_id()) then$b$],
    array['public.customer_credit(uuid)', $a$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$a$, $b$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$],
    array['public.credit_position(uuid,uuid)', $a$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$a$, $b$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$],
    array['public.account_statement(uuid)', $a$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$a$, $b$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$],
    array['public.unpaid_release_invoices(uuid,uuid)', $a$coalesce(i.zoho_status, '') <> 'Paid' and not (public.kl_tenant(i.tenant_id) and public._invoice_balance(i.id) <= 0.005) -- 3520
$a$, $b$coalesce(i.zoho_status, '') <> 'Paid'
$b$],
    array['public.unpaid_release_invoices(uuid,uuid)', $a$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$a$, $b$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$b$],
    array['public.check_receipt()', $a$  end if;
  if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then -- 3520: Kinetic too
    v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351
    if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
  end if;
$a$, $b$    if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then
      v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351
      if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
    end if;
  end if;
$b$],
    array['public.ff_payment_summary(uuid)', $a$if public._rks_pay_rules(public.auth_tenant_id()) then -- 3351, 3520$a$, $b$if public.is_rks_tenant(public.auth_tenant_id()) then -- 3351$b$],
    array['public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)', $a$if public._rks_pay_rules(i.tenant_id) then v_total$a$, $b$if public.is_rks_tenant(i.tenant_id) then v_total$b$],
    array['public.tg_rks_credit_settles()', $a$public._rks_pay_rules(new.tenant_id)$a$, $b$public.is_rks_tenant(new.tenant_id)$b$],
    array['public._note_adjust(uuid)', $a$public._rks_pay_rules(n.tenant_id)$a$, $b$public.is_rks_tenant(n.tenant_id)$b$],
    array['public._invoice_balance(uuid)', $a$public._rks_pay_rules(i.tenant_id)$a$, $b$public.is_rks_tenant(i.tenant_id)$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3520: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
delete from public._functions_before where migration = 3520 and signature = '(done)';
