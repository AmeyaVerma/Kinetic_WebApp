-- The live bodies (26 Dec 2026, after the ERP files) of the calls about our own work that 3802 closes to portal logins.
create function public._portal_fenced() returns boolean language sql stable security definer as $$ select public.auth_role() = 'customer' $$;
CREATE OR REPLACE FUNCTION public.booking_close_blockers(p_ff uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text[] := '{}'; v_unpaid text;
begin
  -- 1018: on RKS, empty returned + invoices paid
  if public.ff_rules_tenant((select s.tenant_id from public.ff_shipments s where s.id = p_ff)) then return public.rks_close_blockers(p_ff); end if;
  if not exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) then
    v := v || 'the last lifecycle step "Close shipment" is not ticked'::text;
  end if;
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'draft ' || i.doc_kind) || case when coalesce(i.status, '') = 'Draft' then ' (draft)' else '' end, ', ' order by i.created_at)
    into v_unpaid
    from public.invoices i
   where i.ff_shipment_id = p_ff and i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;
  return v;
end $function$
;
-- 3760; the check itself is tested on a copy
create or replace function public._portal_not_mine(p_booking uuid, p_ff uuid, p_party uuid default null) returns boolean language sql stable as $$ select false $$;
CREATE OR REPLACE FUNCTION public.unpaid_release_invoices(p_booking uuid, p_ff uuid)
 RETURNS TABLE(id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.id, i.erp_ref, i.zoho_invoice_number, case when (select public.can_read_invoices()) or public.kl_tenant(i.tenant_id) and (select public.kl_sees_amounts()) then i.grand_total end, i.currency from public.invoices i
   where not public._portal_not_mine(p_booking, p_ff) and i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and (i.deleted_at is null or not public._rks_pay_rules(i.tenant_id))
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid' and not (public.kl_tenant(i.tenant_id) and public._invoice_balance(i.id) <= 0.005) -- 3520
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff))
$function$
;
CREATE OR REPLACE FUNCTION public.ff_missing_mandatory(p_ff uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; out text[] := '{}';
  have text[]; v_si boolean;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then return out; end if;
  select coalesce(array_agg(distinct f.slot), '{}') into have from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded';
  v_si := 'SI' = any(have);
  if s.booking_type = 'Import' then
    if not v_si and not ('MBL_DRAFT' = any(have)) then out := array_append(out, 'MBL draft'); end if;
    if not ('HBL_DRAFT' = any(have)) then out := array_append(out, 'HBL draft'); end if;
    if not v_si and not ('MBL' = any(have)) then out := array_append(out, 'MBL'); end if;
    if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    if not ('DO' = any(have)) then out := array_append(out, 'DO'); end if;
    if not ('FREIGHT_CERT' = any(have)) then out := array_append(out, 'Freight certificate'); end if;
  elsif s.booking_type = 'Export' then
    if not ('LEO' = any(have)) then out := array_append(out, 'LEO'); end if;
    if not ('SHIPPING_BILL' = any(have)) then out := array_append(out, 'SB copy'); end if;
    if v_si then
      if not ('HBL_DRAFT' = any(have)) then out := array_append(out, 'HBL draft'); end if;
      if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    elsif not ('MBL' = any(have) or 'HBL' = any(have)) then out := array_append(out, 'MBL or HBL'); end if;
    if not ('BOOKING_COPY' = any(have)) then out := array_append(out, 'Booking copy'); end if;
  end if;
  return out;
end $function$
;
CREATE OR REPLACE FUNCTION public.rks_arrival_missing(p_ff uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when auth.uid() is null or exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id()) then array_remove(array[
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'MBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'MBL' end,
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'HBL' end
  ], null) end
$function$
;
CREATE OR REPLACE FUNCTION public.ff_steps_for(p_ff uuid)
 RETURNS SETOF lifecycle_steps
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select st.* from public.ff_steps_raw(p_ff) st
   where exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id())
     and (not st.invoicing or public.acc_gate('rb.lifecycle.invoice_steps.view', (public.auth_role() = 'admin')))
$function$
;
CREATE OR REPLACE FUNCTION public.party_gstin_gap(p_party uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p public.parties%rowtype; v_name text; v_label text;
begin
  select * into p from public.parties where id = p_party and (auth.uid() is null or tenant_id = public.auth_tenant_id());
  if not found then return null; end if;
  if coalesce(trim(p.gstin), '') <> '' then return null; end if;
  if p.gst_treatment = 'overseas' then return null; end if;
  if p.gst_treatment is null and coalesce(trim(p.country), '') <> '' and p.country !~* '^(india|in|ind|bharat)$' then return null; end if;
  if p.gst_treatment in ('business_none', 'consumer') and p.gst_none_confirmed_at is not null then return null; end if;
  v_name := coalesce(nullif(trim(p.display_name), ''), p.legal_name);
  v_label := case p.gst_treatment
    when 'business_gst' then 'Registered Business - Regular' when 'business_registered_composition' then 'Registered Business - Composition'
    when 'business_sez' then 'Special Economic Zone' when 'deemed_export' then 'Deemed Export' when 'tax_deductor' then 'Tax Deductor'
    when 'sez_developer' then 'SEZ Developer' when 'input_service_distributor' then 'Input Service Distributor' end;
  if v_label is not null then
    return format('%s is set as %s but has no GSTIN. Add the GSTIN in Parties before making this invoice.', v_name, v_label);
  end if;
  return format('%s has no GSTIN. Add it in Parties before making this invoice. If %s is not registered for GST, open the party and press Confirm no GSTIN under GST treatment.', v_name, v_name);
end $function$
;
CREATE OR REPLACE FUNCTION public.customer_overdue(p_party uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when not public._may_see_overdue() then jsonb_build_object('overdue', count(i.id) > 0) else jsonb_build_object('overdue', count(i.id) > 0, 'count', count(i.id), 'amount', coalesce(sum(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id)), 0), 'invoices', coalesce(string_agg(coalesce(i.erp_ref, i.invoice_no), ', '), ''),
         'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party and p.tenant_id = public.auth_tenant_id())) end
    from public.invoices i
   where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.doc_kind = 'Tax Invoice'
     and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')
     and coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) + public._note_adjust(i.id) > 0.005
     and i.due_date is not null and i.due_date < (now() at time zone 'Asia/Kolkata')::date
$function$
;
