-- Undo 1611: puts create_tax_invoice, record_receipt, invoice_tds_block and the two 1610 report reads back as 1610 left them, and drops the
-- 1611 functions, triggers and override columns. Receipts, UTRs, payment advice files and TDS letters stay. The Admin override records
-- (who allowed which draft and why) are lost with the columns; the audit log keeps the invoice row changes.
begin;
do $u$
declare d text; n text; i int; j int;
  k1 text := '  -- 1611: RKS, the draft needs payment';
  k2 text := '  select * into cs from public.company_settings where tenant_id = inv.tenant_id;';
begin
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  if position('-- 1611:' in d) = 0 then raise notice '1611 undo: create_tax_invoice has no 1611 change'; return; end if;
  i := position(k1 in d); j := position(k2 in d);
  if i = 0 or j <= i then raise exception '1611 undo: create_tax_invoice text not as expected; nothing changed'; end if;
  n := left(d, i - 1) || $b$  -- 1610: RKS, the draft must be paid in full (receipts with UTR and payment advice) before it becomes a Tax Invoice
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma'
     and exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%')
     and (not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null)
          or public._invoice_balance(inv.id) > 0.005) then
    raise exception 'Not paid yet. Mark the draft paid (UTR and payment advice) first; a Tax Invoice is made only once it is paid in full.' using errcode = 'restrict_violation';
  end if;
$b$ || substr(d, j);
  n := replace(n, 'and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) and not public._rks_tenant(inv.tenant_id) then',
                  'and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) then');
  n := replace(n, '     and public._invoice_balance(inv.id) <= 0.005 -- 1611: on RKS only once nothing is missing' || chr(10) ||
                  '     and (not public._rks_tenant(inv.tenant_id) or cardinality(public._rks_pay_missing(inv.id)) = 0) then',
                  '     and public._invoice_balance(inv.id) <= 0.005 then');
  execute n;
end $u$;
do $u$
declare d text; n text;
begin
  d := pg_get_functiondef('public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text)'::regprocedure);
  if position('-- 1611:' in d) = 0 then raise notice '1611 undo: record_receipt has no 1611 change'; return; end if;
  n := replace(d, '  -- 1611: on RKS, not Paid while the TDS declaration is pending' || chr(10) ||
    '  if v_bal <= 0.005 and not v_pf and not (public._rks_tenant(i.tenant_id) and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)) then',
    '  if v_bal <= 0.005 and not v_pf then');
  n := replace(n, '''paid'', v_bal <= 0.005 and not (public._rks_tenant(i.tenant_id) and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)),',
    '''paid'', v_bal <= 0.005,');
  execute n;
end $u$;
do $u$
declare d text;
begin
  d := pg_get_functiondef('public.invoice_tds_block(uuid)'::regprocedure);
  if position('-- 1611:' in d) = 0 then raise notice '1611 undo: invoice_tds_block has no 1611 change'; return; end if;
  execute replace(d, chr(10) || '  if i.tax_override_at is not null then return null; end if; -- 1611: an Admin allowed this Tax Invoice', '');
end $u$;

-- the two report reads as 1610 left them
create or replace function public.rks_invoice_report(p_include_test boolean default false)
returns table(
  invoice_id uuid, invoice_ref text, doc text, invoice_date date, due_date date, party_id uuid, party_name text, currency text,
  total numeric, cash numeric, tds numeric, balance numeric, pay_status text, days_past_due integer, last_paid_on date, utrs text,
  ff_shipment_id uuid, booking_ref text, shipper text, consignee text, pol text, pod text, container_nos text, hbl_no text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not public.acc_gate('acc.invoices.view', public.can_read_accounts()) then return; end if;
  return query
  with inv as (
    select i.id, coalesce(i.erp_ref, i.invoice_no) as ref, case when i.doc_kind = 'Proforma' then 'Draft' else 'Tax Invoice' end as doc, i.invoice_date, i.due_date, i.party_id, i.party_name, i.currency, i.ff_shipment_id,
           coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) as tot,
           -- paid outside the receipts (an older Mark as paid, or Zoho says Paid) counts as paid in full
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid') as paid_flag
      from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))
       and (p_include_test or not coalesce(i.is_test, false))),
  r as (
    select x.invoice_id, coalesce(sum(x.amount), 0) as cash, coalesce(sum(x.tds_amount), 0) as tds, max(x.received_on) as last_on,
           string_agg(distinct nullif(trim(x.reference), ''), ', ') as utrs
      from public.invoice_receipts x
     where x.tenant_id = v_t and x.voided_at is null and x.invoice_id in (select id from inv)
     group by x.invoice_id),
  c as (
    select k.ff_shipment_id, string_agg(k.container_no, ', ' order by k.container_no) as nos
      from public.ff_containers k
     where k.tenant_id = v_t and coalesce(trim(k.container_no), '') <> '' and k.ff_shipment_id in (select inv.ff_shipment_id from inv)
     group by k.ff_shipment_id),
  b as (
    select inv.*, coalesce(r.cash, 0) as cash, coalesce(r.tds, 0) as tds, r.last_on, r.utrs,
           case when inv.paid_flag then 0 else greatest(round(inv.tot - coalesce(r.cash, 0) - coalesce(r.tds, 0), 2), 0) end as bal,
           v_today - coalesce(inv.due_date, inv.invoice_date) as d
      from inv left join r on r.invoice_id = inv.id)
  select b.id, b.ref, b.doc, b.invoice_date, b.due_date, b.party_id, b.party_name, b.currency,
         b.tot, b.cash, b.tds, b.bal,
         case when b.bal <= 0.005 then 'Paid'
              when b.cash + b.tds > 0.005 then 'Part paid'
              when b.d > 0 then 'Overdue'
              else 'Pending' end,
         case when b.bal <= 0.005 then 0 else greatest(b.d, 0) end,
         b.last_on, b.utrs,
         b.ff_shipment_id, s.ref, nullif(trim(s.shipper), ''), nullif(trim(s.consignee), ''),
         nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), nullif(trim(coalesce(s.fpod, s.destination)), ''), c.nos, nullif(trim(s.hbl_no), '')
    from b
    left join public.ff_shipments s on s.id = b.ff_shipment_id and s.tenant_id = v_t
    left join c on c.ff_shipment_id = b.ff_shipment_id
   order by b.invoice_date desc, b.ref desc;
end $$;

revoke all on function public.rks_invoice_report(boolean) from public, anon;
grant execute on function public.rks_invoice_report(boolean) to authenticated;

-- Per booking: 'Paid' (every saved draft and issued Tax Invoice settled), 'Pending' (at least one with a balance) or 'Not invoiced' (none yet).
-- Staff logins only (customer and agent logins get nothing). Only the word goes out, never an amount, so the DSR and the
-- Customer sheet stay free of money.
create or replace function public.rks_booking_pay_status(p_ids uuid[])
returns table(ff_shipment_id uuid, pay_status text, invoices integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or p_ids is null then return; end if;
  if exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent')) then return; end if;
  return query
  with s as (
    select x.id from public.ff_shipments x where x.tenant_id = v_t and x.id = any (p_ids)),
  inv as (
    select i.ff_shipment_id as sid,
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
             or coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005) as paid
      from public.invoices i
     where i.tenant_id = v_t and i.ff_shipment_id in (select id from s) and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))))
  select s.id,
         case when count(inv.sid) = 0 then 'Not invoiced' when bool_and(inv.paid) then 'Paid' else 'Pending' end,
         count(inv.sid)::integer
    from s left join inv on inv.sid = s.id
   group by s.id;
end $$;

revoke all on function public.rks_booking_pay_status(uuid[]) from public, anon;
grant execute on function public.rks_booking_pay_status(uuid[]) to authenticated;

drop trigger if exists zz_rks_tds_letter_paid on public.ff_doc_files;
drop trigger if exists aa_guard_rks_receipt on public.invoice_receipts;
drop trigger if exists zz_guard_rks_tax_override on public.invoices;
drop function if exists public.rks_tds_letter_paid_trg();
drop function if exists public.guard_rks_receipt();
drop function if exists public.guard_rks_tax_override();
drop function if exists public.rks_receipts_report(boolean);
drop function if exists public.rks_pay_gaps(boolean);
drop function if exists public.rks_tax_override(uuid, text, boolean);
drop function if exists public.rks_tax_invoice_check(uuid);
drop function if exists public._rks_pay_missing(uuid);
drop function if exists public._rks_tenant(uuid);
alter table public.invoices drop column if exists tax_override_at, drop column if exists tax_override_by,
  drop column if exists tax_override_by_name, drop column if exists tax_override_reason;
commit;
