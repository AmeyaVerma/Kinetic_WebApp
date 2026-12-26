-- Undo 3351: credit notes no longer count in the balance; the index stays.
drop trigger if exists zy_rks_credit_settles on public.invoices;
drop function if exists public.tg_rks_credit_settles();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.md_company_report()', $b$'got', g.got, 'open', case when public.is_rks_tenant(v_t) then public._invoice_balance(i.id) end, 'got_on'$b$, $a$'got', g.got, 'got_on'$a$],
    array['public.ff_payment_summary(uuid)', $b$  if public.is_rks_tenant(public.auth_tenant_id()) then -- 3351
    select coalesce(sum(case when i.status = 'Paid' or i.zoho_status = 'Paid' then 0 else public._invoice_balance(i.id) * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(i.total_inr / nullif(i.grand_total, 0), i.fx_rate, 1) end end), 0) into v_bal from public.invoices i
     where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
    return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', round(v_bal, 2),
      'state', case when v_n = 0 then 'no invoice' when v_bal <= 0.005 then 'paid' when v_rec > 0 then 'part paid' else 'unpaid' end);
  end if;
  return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', v_tot - v_rec,$b$, $a$  return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', v_tot - v_rec,$a$],
    array['public.ff_payment_summary(uuid)', $b$declare v_bal numeric; v_tot numeric;$b$, $a$declare v_tot numeric;$a$],
    array['public.customer_overdue(uuid)', $b$and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id) > 0.005$b$, $a$and public._invoice_balance(i.id) + public._note_adjust(i.id) > 0.005$a$],
    array['public.customer_overdue(uuid)', $b$sum(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id))$b$, $a$sum(public._invoice_balance(i.id) + public._note_adjust(i.id))$a$],
    array['public.rks_close_blockers(uuid)', $b$public._invoice_balance(i.id) > 0); -- 3322, 3351$b$, $a$public._invoice_balance(i.id) + case when i.doc_kind = 'Tax Invoice' and public.is_rks_tenant(i.tenant_id) then least(public._note_adjust(i.id), 0) else 0 end > 0); -- 3322$a$],
    array['public.tds_short_check(uuid,numeric)', $b$round(public._invoice_balance(i.id) - coalesce(p_cash, 0), 2)$b$, $a$round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) - coalesce(p_cash, 0), 2)$a$],
    array['public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)', $b$  v_settled := public._invoice_settled(i.id);
  if public.is_rks_tenant(i.tenant_id) then v_total := public._invoice_balance(i.id) + v_settled; end if; -- 3351: less its credit notes
$b$, $a$  v_settled := public._invoice_settled(i.id);
$a$],
    array['public.check_receipt()', $b$v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351$b$, $a$v_gap := round(v_total - public._invoice_settled(i.id) - new.amount - new.tds_amount, 2);$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3351: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
CREATE OR REPLACE FUNCTION public._invoice_balance(p_inv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO 'public'
AS $function$
  select round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id), 2) from public.invoices i where i.id = p_inv
$function$;
CREATE OR REPLACE FUNCTION public._note_adjust(p_inv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(case n.doc_kind when 'Debit Note' then coalesce(n.grand_total, n.total_inr, 0) else -coalesce(n.grand_total, n.total_inr, 0) end), 0)
    from public.invoices n
   where n.against_invoice_id = p_inv and n.doc_kind in ('Credit Note', 'Debit Note') and n.locked_at is not null
     and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')
$function$;
