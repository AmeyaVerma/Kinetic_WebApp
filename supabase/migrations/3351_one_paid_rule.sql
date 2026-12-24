-- 3351 (joint check of audit round 1: F6, F69, F122). RKS: one answer to "is this invoice paid, and what is left on it", in _invoice_balance. Before, the DO block and
-- Receivables took credit notes off while Paid, the unpaid alerts, the reminders, the customer check and the customer ledger did not; an invoice credited 100 and paid
-- the rest was free for the DO but never became Paid.
--  * left = total, less what was received (money, TDS, round-off of up to a rupee), less its issued credit notes. Credit notes never push it below zero.
--  * a round-off is worked out on that amount, so 900.40 left after a credit note and 900 received is settled too (3302 compared with the whole invoice).
--  * no more than that amount can be received.
--  * a debit note is paid on its own. Until then it is owed on the invoice; once paid it is not asked for a second time.
--  * an invoice whose last open amount goes with a credit note becomes Paid, and opens again if that note is deleted. The DO still waits for the Admin's yes (3311).
-- Kinetic and Fedrex: nothing changes.
create index if not exists invoices_against_idx on public.invoices (against_invoice_id) where against_invoice_id is not null;

create or replace function public._invoice_balance(p_inv uuid) returns numeric language sql stable security definer cost 1000 set search_path to 'public' as $$
  select round(case when x.owed > 0 and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and public.is_rks_tenant(i.tenant_id) then greatest(0, x.owed - coalesce((
      select sum(coalesce(n.grand_total, n.total_inr, 0)) from public.invoices n where n.against_invoice_id = i.id and n.doc_kind = 'Credit Note' and n.locked_at is not null
         and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')), 0)) else x.owed end, 2)
    from public.invoices i cross join lateral (select coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) owed) x where i.id = p_inv
$$;

create or replace function public._note_adjust(p_inv uuid) returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(case n.doc_kind when 'Debit Note' then coalesce(n.grand_total, n.total_inr, 0) - case when public.is_rks_tenant(n.tenant_id) then public._invoice_settled(n.id) else 0 end
                      else -coalesce(n.grand_total, n.total_inr, 0) end), 0)
    from public.invoices n
   where n.against_invoice_id = p_inv and n.doc_kind in ('Credit Note', 'Debit Note') and n.locked_at is not null
     and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')
$$;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.check_receipt()', $a$v_gap := round(v_total - public._invoice_settled(i.id) - new.amount - new.tds_amount, 2);$a$, $b$v_gap := round(public._invoice_balance(i.id) - new.amount - new.tds_amount, 2); -- 3351$b$],
    array['public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)', $a$  v_settled := public._invoice_settled(i.id);
$a$, $b$  v_settled := public._invoice_settled(i.id);
  if public.is_rks_tenant(i.tenant_id) then v_total := public._invoice_balance(i.id) + v_settled; end if; -- 3351: less its credit notes
$b$],
    array['public.tds_short_check(uuid,numeric)', $a$round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) - coalesce(p_cash, 0), 2)$a$, $b$round(public._invoice_balance(i.id) - coalesce(p_cash, 0), 2)$b$],
    -- the balance has the credit notes in it now, so they are not taken off a second time
    array['public.rks_close_blockers(uuid)', $a$public._invoice_balance(i.id) + case when i.doc_kind = 'Tax Invoice' and public.is_rks_tenant(i.tenant_id) then least(public._note_adjust(i.id), 0) else 0 end > 0); -- 3322$a$, $b$public._invoice_balance(i.id) > 0); -- 3322, 3351$b$],
    array['public.customer_overdue(uuid)', $a$sum(public._invoice_balance(i.id) + public._note_adjust(i.id))$a$, $b$sum(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id))$b$],
    array['public.customer_overdue(uuid)', $a$and public._invoice_balance(i.id) + public._note_adjust(i.id) > 0.005$a$, $b$and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id) > 0.005$b$],
    array['public.ff_payment_summary(uuid)', $a$declare v_tot numeric;$a$, $b$declare v_bal numeric; v_tot numeric;$b$],
    array['public.md_company_report()', $a$'got', g.got, 'got_on'$a$, $b$'got', g.got, 'open', case when public.is_rks_tenant(v_t) then public._invoice_balance(i.id) end, 'got_on'$b$],
    -- Lifecycle's payment line called an invoice "part paid" when TDS, a round-off or a credit note had settled the rest
    array['public.ff_payment_summary(uuid)', $a$  return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', v_tot - v_rec,$a$, $b$  if public.is_rks_tenant(public.auth_tenant_id()) then -- 3351
    select coalesce(sum(case when i.status = 'Paid' or i.zoho_status = 'Paid' then 0 else public._invoice_balance(i.id) * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(i.total_inr / nullif(i.grand_total, 0), i.fx_rate, 1) end end), 0) into v_bal from public.invoices i
     where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
    return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', round(v_bal, 2),
      'state', case when v_n = 0 then 'no invoice' when v_bal <= 0.005 then 'paid' when v_rec > 0 then 'part paid' else 'unpaid' end);
  end if;
  return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', v_tot - v_rec,$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3351: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

create or replace function public.tg_rks_credit_settles() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_bal numeric;
begin
  if new.doc_kind is distinct from 'Credit Note' or new.against_invoice_id is null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
  select * into i from public.invoices where id = new.against_invoice_id and doc_kind = 'Tax Invoice' and deleted_at is null and coalesce(status, '') not in ('Draft', 'Cancelled', 'Void');
  -- only an invoice with a payment of its own is called Paid; one credited in full has nothing left, and needs no mark
  if not found or not exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null) then return null; end if;
  v_bal := public._invoice_balance(i.id);
  if v_bal <= 0.005 and i.status <> 'Paid' then
    update public.invoices set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(new.tax_invoice_by, 'Finance'), paid_approved_by = coalesce(new.tax_invoice_by, 'Finance'),
           paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null) where id = i.id;
  elsif v_bal > 0.005 and i.status = 'Paid' and coalesce(i.zoho_status, '') <> 'Paid' then
    update public.invoices set paid_at = null, status = case when i.zoho_invoice_id is not null then 'Zoho synced' else 'Approved' end where id = i.id;
  end if;
  return null;
end $$;
revoke all on function public.tg_rks_credit_settles() from public, anon, authenticated;
drop trigger if exists zy_rks_credit_settles on public.invoices;
create trigger zy_rks_credit_settles after update of locked_at, deleted_at, status on public.invoices for each row
  when (new.doc_kind = 'Credit Note' and (new.locked_at is distinct from old.locked_at or new.deleted_at is distinct from old.deleted_at or new.status is distinct from old.status))
  execute function public.tg_rks_credit_settles();
