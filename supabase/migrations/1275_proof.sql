-- Proof for 1275, run before and after. Read only.
-- 1. Is the booking check still there? (before: true, true; after: false, false)
select strpos(pg_get_functiondef('public.guard_ff_new_booking()'::regprocedure), 'IEC and GSTIN are needed') > 0 as booking_guard_has_check,
       strpos(pg_get_functiondef('public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)'::regprocedure), 'IEC and GSTIN are needed') > 0 as reuse_has_check;
-- 2. RKS parties by what an invoice would need (after: only those with a gap are blocked at invoice time)
select case when coalesce(trim(p.gstin), '') <> '' then 'has GSTIN'
            when p.gst_treatment = 'overseas' then 'overseas, no GSTIN needed'
            else 'no GSTIN: invoice blocked until added or confirmed' end as invoice_gstin, count(*)
  from public.parties p where public.is_rks_tenant(p.tenant_id) group by 1 order by 1;
-- 3. Open RKS proformas whose party would be blocked at Tax Invoice (after 1275; uses party_gstin_gap when it exists)
select i.invoice_no, i.party_name, i.party_gstin from public.invoices i join public.parties p on p.id = i.party_id
 where public.is_rks_tenant(i.tenant_id) and i.made_in_erp and i.locked_at is null and i.doc_kind = 'Proforma'
   and coalesce(trim(p.gstin), '') = '' and coalesce(p.gst_treatment, '') <> 'overseas';
-- 4. Row counts that must not change
select (select count(*) from public.parties) parties, (select count(*) from public.ff_shipments) bookings, (select count(*) from public.invoices) invoices,
       (select count(*) from public.parties where gst_treatment is not null) with_treatment;
