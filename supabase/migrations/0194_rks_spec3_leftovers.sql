-- 0194 Spec v3 leftovers (RKS): Admin approval for credit and debit notes (D3), the recycle list of deleted invoices (A16),
-- new invoice items go through approval (D4), and container numbers are searchable in the Tracker (A11).

------------------------------------------------------------ 1. approval type
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','invoice_note']));

------------------------------------------------------------ 2. credit and debit notes need an Admin's approval, with a reason and the original linked
create or replace function public.request_note_approval(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare inv public.invoices%rowtype;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and doc_kind in ('Credit Note', 'Debit Note');
  if not found then raise exception 'That note does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This note is already created.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.status = 'Pending') then
    raise exception 'An approval request for this note is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'invoice_note', p_id::text, inv.erp_ref, inv.doc_kind || ' ' || coalesce(inv.erp_ref, '') || ' for ' || coalesce(inv.party_name, '') || ', ' || inv.currency || ' ' || coalesce(inv.grand_total, 0)::text || ': ' || trim(p_reason),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('reason', trim(p_reason), 'against', inv.against_invoice_id, 'amount', inv.grand_total, 'currency', inv.currency));
end $$;
revoke all on function public.request_note_approval(uuid, text) from public, anon;
grant execute on function public.request_note_approval(uuid, text) to authenticated;

create or replace function public.create_tax_invoice(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; cs public.company_settings%rowtype; v_me text; v_pct numeric; v_over boolean; v_rks boolean;
begin
  if public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Finance or an Admin can create a Tax Invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This invoice is already created.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;
  if coalesce(trim(cs.gstin), '') = '' then raise exception 'The company GSTIN is missing in Company settings.' using errcode = 'restrict_violation'; end if;
  if inv.tax_treatment = 'ZERO_RATED_LUT' and coalesce(trim(cs.lut_number), '') = '' then
    raise exception 'This is an export. Add the LUT number in Company settings before creating the Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  select exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%') into v_rks;
  if v_rks and inv.doc_kind in ('Credit Note', 'Debit Note') then
    if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = inv.id::text and a.status = 'Approved') then
      raise exception 'A % needs Admin approval first. Request it with a reason.', inv.doc_kind using errcode = 'restrict_violation';
    end if;
  end if;
  v_pct := coalesce(cs.discount_approval_pct, 5);
  select exists (select 1 from public.invoice_lines l where l.invoice_id = inv.id and l.amount > 0 and l.discount * 100 > l.amount * v_pct) into v_over;
  if v_over and inv.discount_approved_by is null then
    raise exception 'A line discount is above % percent. Ask for approval first (Request discount approval).', v_pct using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set
    doc_kind = case when doc_kind = 'Proforma' then 'Tax Invoice' else doc_kind end,
    status = 'Approved', locked_at = now(), tax_invoice_at = now(), tax_invoice_by = v_me
  where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $fn$;
revoke all on function public.create_tax_invoice(uuid) from public, anon;
grant execute on function public.create_tax_invoice(uuid) to authenticated;

------------------------------------------------------------ 3. the recycle list: deleted invoices of the last 30 days
create or replace function public.list_deleted_invoices() returns table (id uuid, number text, doc_kind text, party_name text, currency text, grand_total numeric, deleted_at timestamptz, delete_reason text)
language sql stable security definer set search_path to 'public' as $$
  select i.id, coalesce(i.erp_ref, i.invoice_no), i.doc_kind, i.party_name, i.currency, i.grand_total, i.deleted_at, i.delete_reason
    from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.deleted_at is not null and i.deleted_at > now() - interval '30 days'
     and public.auth_role() in ('admin', 'finance')
   order by i.deleted_at desc
$$;
revoke all on function public.list_deleted_invoices() from public, anon;
grant execute on function public.list_deleted_invoices() to authenticated;

------------------------------------------------------------ 4. D4: a new invoice item added by anyone but an Admin becomes an approval
do $do$
declare def text := pg_get_functiondef('public.apply_master_change(uuid)'::regprocedure);
begin
  if position('''invoice_items''' in def) = 0 then
    def := replace(def, '''lifecycle_steps'')', '''lifecycle_steps'',''invoice_items'')');
    execute def;
  end if;
end $do$;
drop trigger if exists aa_route_master_change on public.invoice_items;
create trigger aa_route_master_change before insert or update or delete on public.invoice_items for each row execute function public.route_master_change();

------------------------------------------------------------ 5. container numbers are searchable in the Tracker
create or replace view public.tracker_view with (security_invoker = true) as
 SELECT b.tenant_id,
    'booking'::text AS kind,
    b.id,
    b.booking_ref AS ref,
    b.booking_party_name AS customer,
    b.direction AS mode_or_direction,
    b.pol,
    b.pod,
    NULLIF(concat_ws(' '::text, b.vessel_name, b.voyage_no), ''::text) AS carrier,
    NULLIF(array_to_string(b.container_nos, ', '::text), ''::text) AS cargo_ref,
    b.etd,
    b.eta,
    booking_stage(b.id, b.direction, b.cancelled, b.voided) AS stage,
    booking_next_action(b.id, b.direction, b.cancelled, b.voided) AS next_action,
    la.changed_at AS last_update_at,
    la.actor_name AS last_update_by,
    COALESCE(b.cancelled, false) AS cancelled,
    COALESCE(b.voided, false) AS voided,
    NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND (EXISTS ( SELECT 1
           FROM unnest(ARRAY[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c(c)
          WHERE c.c IS NOT NULL AND c.c >= now() AND c.c <= (now() + '3 days'::interval))) AS flag_cutoff,
    b.direction = 'Import'::text AND NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND b.free_days_dest IS NOT NULL AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) >= CURRENT_DATE AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) <= (CURRENT_DATE + 3) AS flag_free_days,
    COALESCE(b.workflow_status = 'Hold'::text, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no, array_to_string(b.container_nos, ' '::text), ( SELECT string_agg((x.bl_number || ' '::text) || COALESCE(x.mbl_number, ''::text), ' '::text) AS string_agg
           FROM bls x
          WHERE x.booking_id = b.id))) AS search_text,
    b.created_at,
    b.is_test,
    b.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE p.id = b.sales_owner_id) AS sales_owner_name,
    false AS flag_vendor_bill
   FROM bookings b
     LEFT JOIN LATERAL last_update_of(b.id) la(changed_at, actor_name) ON true
  WHERE is_staff()
UNION ALL
 SELECT f.tenant_id,
    'ff'::text AS kind,
    f.id,
    f.ref,
    f.customer_name AS customer,
    f.mode AS mode_or_direction,
    COALESCE(f.port_of_loading, f.origin) AS pol,
    f.destination AS pod,
    NULLIF(COALESCE(f.line_name, f.carrier_name, concat_ws(' '::text, f.airline, f.flight_no)), ''::text) AS carrier,
    NULLIF(COALESCE(f.awb_no, f.lr_number, f.number_of_containers), ''::text) AS cargo_ref,
    COALESCE(f.pol_etd, f.etd) AS etd,
    COALESCE(f.pod_eta, f.eta) AS eta,
        CASE
            WHEN f.workflow_status = 'Cancelled'::text THEN 'Cancelled'::text
            WHEN f.lc_stage IS NOT NULL THEN f.lc_stage
            ELSE f.stage
        END AS stage,
        CASE
            WHEN f.workflow_status = 'Cancelled'::text OR f.stage = 'Closed'::text OR f.lc_closed THEN NULL::text
            WHEN f.lc_stage IS NOT NULL THEN f.lc_next
            ELSE ( SELECT s.name
               FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s(ord, name)
              WHERE s.ord = (( SELECT s2.ord + 1
                       FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s2(ord, name)
                      WHERE s2.name = f.stage)))
        END AS next_action,
    COALESCE(f.lc_last_at, la.changed_at) AS last_update_at,
    COALESCE(f.lc_last_by, la.actor_name) AS last_update_by,
    COALESCE(f.workflow_status = 'Cancelled'::text, false) AS cancelled,
    false AS voided,
    false AS flag_cutoff,
    false AS flag_free_days,
    COALESCE(f.credit_hold, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, f.ref, f.customer_name, f.origin, f.port_of_loading, f.destination, f.carrier_name, f.line_name, f.mbl_no, f.hbl_no, f.agent_booking_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no, ( SELECT string_agg(cc.container_no, ' '::text) FROM ff_containers cc WHERE cc.ff_shipment_id = f.id))) AS search_text,
    f.created_at,
    f.is_test,
    f.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE p.id = f.sales_owner_id) AS sales_owner_name,
    (EXISTS ( SELECT 1
           FROM vendor_bills vb
          WHERE vb.ff_shipment_id = f.id AND vb.status = 'Variance'::text)) AS flag_vendor_bill
   FROM ff_shipments f
     LEFT JOIN LATERAL last_update_of(f.id) la(changed_at, actor_name) ON true
  WHERE is_staff();
