-- A second run stops here and changes nothing; 3520_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3520 and signature = '(done)') then raise exception '3520 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3520 (F6, F69, F1, "one paid rule", D3). Kinetic freight and NVOCC count an invoice as paid the way RKS does (3351), and Paid comes only from a real payment (3300).
--  * left on an invoice = total, less money, TDS and a round-off of up to one rupee (INR), less its issued credit notes. Nothing left = Paid;
--  * a deleted invoice never counts as unpaid, in the release check, the customer's statement or the credit figures;
--  * the older "mark paid by request" is closed for Kinetic, also when an approver says yes to one. A document fee paid with Record payment moves its request on.
-- _rks_pay_rules (true for RKS and Kinetic, made in 2600) is the named test for this one feature. RKS and Fedrex: nothing changes.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._invoice_balance(uuid)', $a$public.is_rks_tenant(i.tenant_id)$a$, $b$public._rks_pay_rules(i.tenant_id)$b$],
    array['public._note_adjust(uuid)', $a$public.is_rks_tenant(n.tenant_id)$a$, $b$public._rks_pay_rules(n.tenant_id)$b$],
    array['public.tg_rks_credit_settles()', $a$public.is_rks_tenant(new.tenant_id)$a$, $b$public._rks_pay_rules(new.tenant_id)$b$],
    array['public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)', $a$if public.is_rks_tenant(i.tenant_id) then v_total$a$, $b$if public._rks_pay_rules(i.tenant_id) then v_total$b$],
    array['public.ff_payment_summary(uuid)', $a$if public.is_rks_tenant(public.auth_tenant_id()) then -- 3351$a$, $b$if public._rks_pay_rules(public.auth_tenant_id()) then -- 3351, 3520$b$],
    array['public.check_receipt()', $a$    if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then
      v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351
      if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
    end if;
  end if;
$a$, $b$  end if;
  if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then -- 3520: Kinetic too
    v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351
    if v_gap > 0.005 and v_gap <= 1 then new.round_off := v_gap; end if;
  end if;
$b$],
    array['public.unpaid_release_invoices(uuid,uuid)', $a$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$a$, $b$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$b$],
    array['public.unpaid_release_invoices(uuid,uuid)', $a$coalesce(i.zoho_status, '') <> 'Paid'
$a$, $b$coalesce(i.zoho_status, '') <> 'Paid' and not (public.kl_tenant(i.tenant_id) and public._invoice_balance(i.id) <= 0.005) -- 3520
$b$],
    array['public.account_statement(uuid)', $a$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$a$, $b$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$b$],
    array['public.credit_position(uuid,uuid)', $a$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$a$, $b$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$b$],
    array['public.customer_credit(uuid)', $a$(i.deleted_at is null or not public.is_rks_tenant(i.tenant_id))$a$, $b$(i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))$b$],
    array['public.request_mark_paid(uuid,text,numeric,text,date,text)', $a$if public._rks_tenant(public.auth_tenant_id()) then$a$, $b$if public._rks_pay_rules(public.auth_tenant_id()) then$b$],
    array['public.document_release_blocked_reason(uuid)', $a$i.document_request_id = v_req.id and i.paid_at is not null) into v_paid;$a$, $b$i.document_request_id = v_req.id and (i.paid_at is not null
    or public.kl_tenant(i.tenant_id) and i.deleted_at is null and coalesce(i.grand_total, i.total_inr, 0) > 0 and public._invoice_balance(i.id) <= 0.005)) into v_paid; -- 3520: a proforma is paid by its payments$b$],
    array['public.guard_invoice_paid()', $a$not public._rks_tenant(new.tenant_id)$a$, $b$not public._rks_pay_rules(new.tenant_id)$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3520: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- a document fee is a proforma like any other: once it is paid in full with Record payment, the customer's document request goes on (the closed door did this before)
create or replace function public.tg_kl_document_fee_paid() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.kl_tenant(new.tenant_id) then
    update public.document_requests q set status = 'Paid' from public.invoices i
     where i.id = new.invoice_id and q.id = i.document_request_id and q.tenant_id = new.tenant_id and q.status in ('Approved', 'Invoice sent') and i.deleted_at is null and public._invoice_balance(i.id) <= 0.005;
  end if;
  return null;
end $$;
revoke all on function public.tg_kl_document_fee_paid() from public, anon, authenticated;
drop trigger if exists zz_kl_document_fee_paid on public.invoice_receipts;
create trigger zz_kl_document_fee_paid after insert on public.invoice_receipts for each row execute function public.tg_kl_document_fee_paid();

insert into public._functions_before (migration, signature, body) values (3520, '(done)', 'select 1');
