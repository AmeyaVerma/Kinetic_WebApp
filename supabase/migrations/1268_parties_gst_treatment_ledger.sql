-- 1268 (Siddharth, 17 Dec): Parties get a finance side, for customers and vendors alike.
--   1. New party fields: customer_type (Business or Individual), gst_treatment (Zoho Books' own codes, so the ERP and Zoho hold the
--      same value), tds_section (vendors), opening_balance (INR, plus = the party owes us "Dr", minus = we owe the party "Cr") and
--      opening_balance_date (the cut-over date: documents on or before it are inside the opening balance and are not listed again).
--   2. Existing parties get a GST treatment from what is already on them, only where it is blank: country not India = overseas,
--      a GSTIN = business_gst (Registered Business - Regular), else business_none (Unregistered Business). Customer type = Business.
--      A new party with no treatment gets the same rule on insert (an individual with no GSTIN gets consumer).
--   3. Only an Admin, or staff with the "Customer statement" tick (cust.statement.view), may change the opening balance.
--   4. party_ledger(p_party): every document behind the party's ledger, for the Ledger tab. Sales invoices, debit and credit notes,
--      receipts (cash plus TDS), purchase bills (vendor bills of the agent linked to this party, and AP invoices) and the payments made
--      on them, each with its INR amount. Admin, or staff with cust.statement.view; anyone else is refused. No margin, profit or cost
--      split is returned: only documents and amounts the party itself sees on its own statement.
-- File only: NOT applied. No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1268_undo.sql.

alter table public.parties add column if not exists customer_type text not null default 'Business';
alter table public.parties add column if not exists gst_treatment text;
alter table public.parties add column if not exists tds_section text;
alter table public.parties add column if not exists opening_balance numeric(14,2) not null default 0;
alter table public.parties add column if not exists opening_balance_date date;

alter table public.parties drop constraint if exists parties_customer_type_check;
alter table public.parties add constraint parties_customer_type_check check (customer_type in ('Business', 'Individual'));
alter table public.parties drop constraint if exists parties_gst_treatment_check;
alter table public.parties add constraint parties_gst_treatment_check check (gst_treatment is null or gst_treatment in (
  'business_gst', 'business_registered_composition', 'business_none', 'consumer', 'overseas',
  'business_sez', 'deemed_export', 'tax_deductor', 'sez_developer', 'input_service_distributor'));
alter table public.parties drop constraint if exists parties_tds_section_check;
alter table public.parties add constraint parties_tds_section_check check (tds_section is null or tds_section in ('194C', '194J', '194H', '194I', '194Q', '195', 'none'));

comment on column public.parties.gst_treatment is 'Zoho Books gst_treatment code (business_gst, business_none, consumer, overseas, ...). 1268.';
comment on column public.parties.opening_balance is 'INR. Plus = the party owes us (Dr), minus = we owe the party (Cr), as on opening_balance_date. 1268.';

-- The rule, in one place
create or replace function public.party_gst_treatment_guess(p_country text, p_gstin text, p_type text) returns text
language sql immutable set search_path to 'public' as $$
  select case
    when nullif(trim(coalesce(p_country, '')), '') is not null and lower(trim(p_country)) not in ('india', 'in', 'ind') then 'overseas'
    when nullif(trim(coalesce(p_gstin, '')), '') is not null then 'business_gst'
    when p_type = 'Individual' then 'consumer'
    else 'business_none' end
$$;

-- 2. Backfill blanks only (an Admin's own choice is never overwritten)
update public.parties
   set gst_treatment = public.party_gst_treatment_guess(country, gstin, customer_type)
 where gst_treatment is null;

-- New parties: fill a blank treatment on insert. Money guard on the opening balance.
create or replace function public.parties_finance_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if new.gst_treatment is null then new.gst_treatment := public.party_gst_treatment_guess(new.country, new.gstin, new.customer_type); end if;
    if coalesce(new.opening_balance, 0) <> 0 and auth.uid() is not null and not (public.is_admin() or public.can('cust.statement.view')) then
      raise exception 'Only an Admin, or someone with the Customer statement tick, can set an opening balance.';
    end if;
    return new;
  end if;
  if (new.opening_balance is distinct from old.opening_balance or new.opening_balance_date is distinct from old.opening_balance_date)
     and auth.uid() is not null and not (public.is_admin() or public.can('cust.statement.view')) then
    raise exception 'Only an Admin, or someone with the Customer statement tick, can change the opening balance.';
  end if;
  return new;
end $$;
drop trigger if exists parties_finance_guard on public.parties;
create trigger parties_finance_guard before insert or update on public.parties
  for each row execute function public.parties_finance_guard();

-- 4. The ledger read
create or replace function public.party_ledger(p_party uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_t uuid := public.auth_tenant_id();
  p public.parties%rowtype;
  v_docs jsonb := '[]'::jsonb;
  v_zoho text; v_zoho_treat text;
begin
  if v_t is null or p_party is null then raise exception 'Not signed in.'; end if;
  if not (public.is_admin() or public.can('cust.statement.view')) then
    raise exception 'The ledger is for an Admin, or staff with the Customer statement tick.';
  end if;
  select * into p from public.parties where id = p_party and tenant_id = v_t;
  if not found then raise exception 'Party not found.'; end if;

  with inv as (
    select i.id, i.doc_kind, i.type, i.status, i.currency, i.grand_total, i.paid_at, i.paid_amount,
           coalesce(i.invoice_date, i.created_at::date) as d,
           coalesce(i.erp_ref, i.zoho_invoice_number, i.invoice_no, 'Document') as ref,
           coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) as inr,
           f.ref as booking
      from public.invoices i
      left join public.ff_shipments f on f.id = i.ff_shipment_id
     where i.tenant_id = v_t and i.party_id = p_party and i.deleted_at is null and not coalesce(i.is_test, false)
       and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')
       and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note', 'Vendor Bill')
  ),
  rc as (
    select r.invoice_id, r.received_on, r.amount, r.tds_amount, r.reference
      from public.invoice_receipts r join inv on inv.id = r.invoice_id
     where r.voided_at is null and not coalesce(r.is_test, false)
  ),
  vb as (
    select b.id, coalesce(nullif(trim(b.vendor_invoice_no), ''), b.bill_no) as ref, b.bill_date as d, b.currency, b.amount, b.amount_inr, f.ref as booking
      from public.vendor_bills b
      join public.agents a on a.id = b.vendor_agent_id and a.party_id = p_party
      left join public.ff_shipments f on f.id = b.ff_shipment_id
     where b.tenant_id = v_t and coalesce(b.status, '') <> 'Rejected'
  ),
  docs as (
    -- sales side
    select case inv.doc_kind when 'Tax Invoice' then 'Sales invoice' when 'Debit Note' then 'Debit note' when 'Credit Note' then 'Credit note' else 'Vendor bill' end as kind,
           inv.d as date, inv.ref, inv.booking, inv.currency, inv.grand_total as amount, round(inv.inr, 2) as amount_inr, null::text as utr
      from inv
    union all
    select 'Receipt', rc.received_on, 'Receipt for ' || inv.ref || case when coalesce(rc.tds_amount, 0) > 0 then ' (incl. TDS)' else '' end,
           inv.booking, inv.currency, rc.amount + rc.tds_amount,
           round((rc.amount + rc.tds_amount) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), rc.reference
      from rc join inv on inv.id = rc.invoice_id
    union all
    -- an older invoice marked paid with no receipt: one payment line on its paid date
    select 'Receipt', inv.paid_at::date, 'Payment for ' || inv.ref, inv.booking, inv.currency, coalesce(inv.paid_amount, inv.grand_total),
           round(coalesce(inv.paid_amount, inv.grand_total) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), null
      from inv
     where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null and not exists (select 1 from rc where rc.invoice_id = inv.id)
    union all
    -- purchase side: bills of the agent linked to this party, and what was paid on them
    select 'Vendor bill', vb.d, vb.ref, vb.booking, vb.currency, vb.amount, round(vb.amount_inr, 2), null from vb
    union all
    select 'Payment made', pp.paid_on, 'Payment for ' || vb.ref, vb.booking, 'INR', pp.amount_inr, round(pp.amount_inr, 2), pp.utr
      from public.purchase_payments pp join vb on vb.id = pp.bill_id
     where pp.tenant_id = v_t
  )
  select coalesce(jsonb_agg(to_jsonb(docs) order by docs.date, docs.ref), '[]'::jsonb) into v_docs from docs where docs.amount_inr is not null and docs.amount_inr <> 0;

  select l.zoho_contact_id into v_zoho from public.party_zoho_links l where l.party_id = p_party and l.tenant_id = v_t;
  if v_zoho is not null then
    select zc.gst_treatment into v_zoho_treat from public.zoho_contacts zc where zc.tenant_id = v_t and zc.zoho_contact_id = v_zoho;
  end if;

  return jsonb_build_object(
    'party', jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), p.legal_name), 'legal_name', p.legal_name, 'gstin', p.gstin,
      'customer_type', p.customer_type, 'gst_treatment', p.gst_treatment, 'opening_balance', p.opening_balance, 'opening_balance_date', p.opening_balance_date,
      'linked_agents', (select count(*) from public.agents a where a.party_id = p_party and a.tenant_id = v_t),
      'zoho_contact_id', v_zoho, 'zoho_gst_treatment', v_zoho_treat),
    'docs', v_docs);
end $$;
revoke all on function public.party_ledger(uuid) from public, anon;
grant execute on function public.party_ledger(uuid) to authenticated;
