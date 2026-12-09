-- 0300 (RKS): "Reuse booking". An unwanted booking (for example RKSF2627000004) is turned into another customer's booking WITHOUT cancelling it:
-- same row, same booking number, every booking field, container, rate line and lifecycle tick starts empty, and the old values are kept in full as a JSON snapshot.
--
--  * The "Reuse booking" tick is the existing key rb.reuse.use (only its label changes). Admin always has it; Staff only if ticked. Checked with acc_gate().
--  * reuse_booking(booking, new values, reason): Admin applies at once; Staff with the tick files a request that an Admin approves in Approvals
--    (approve_booking_reuse, replaced here). Both paths run the SAME apply function.
--  * booking_reuse_blockers(booking): the plain-words reasons a booking cannot be reused (the screen hides the button when this is not empty; the server refuses with the same words).
--    Not allowed once: a Tax Invoice or Debit Note is issued, any invoice was pushed to Zoho, a BL is issued or released, the booking is closed,
--    an approved/waiting vendor bill exists, the booking is on an agent statement or SOA, or it is the parent of an LCL consolidation.
--  * Old documents, uploaded files, job-order mails, exceptions and the edit log are NOT touched: they stay linked to the booking. The screen shows them under "Previous use".
--  * The old request_booking_reuse (hold/cancel only, six fields) is dropped.
begin;

update public.access_catalogue set label = 'Reuse booking: do' where key = 'rb.reuse.use';

alter table public.ff_reuse_history add column if not exists requested_by_name text;
alter table public.ff_reuse_history add column if not exists requested_at timestamptz;
alter table public.ff_reuse_history add column if not exists approval_id uuid;
alter table public.ff_reuse_history add column if not exists applied_directly boolean not null default false;

drop function if exists public.request_booking_reuse(uuid, jsonb, text);

-- 1. Why a booking cannot be reused (empty = it can).
create or replace function public.booking_reuse_blockers(p_id uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; r text[] := '{}'; x text;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then return array['That booking does not exist.']; end if;
  if not public.ff_rules_tenant(s.tenant_id) then return array['Reuse booking is only for RKS bookings.']; end if;
  if s.closed_at is not null then r := r || array['The booking is closed.']; end if;
  select string_agg(coalesce(i.invoice_no, i.erp_ref, i.id::text), ', ') into x from public.invoices i
   where i.ff_shipment_id = p_id and i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note')
     and (i.locked_at is not null or coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void', 'Rejected'));
  if x is not null then r := r || ('A Tax Invoice or Debit Note has been issued (' || x || ').'); end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.deleted_at is null and (i.zoho_invoice_id is not null or i.zoho_pushed_at is not null)) then
    r := r || array['An invoice of this booking has been pushed to Zoho.'];
  end if;
  if public.ff_edit_gate(p_id) = 'released'
     or exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = p_id and upper(f.slot) in ('HBL', 'MBL') and f.kind = 'issued' and f.deleted_at is null) then
    r := r || array['A BL has been issued or released.'];
  end if;
  if exists (select 1 from public.vendor_bills v where v.ff_shipment_id = p_id and coalesce(v.status, '') <> 'Rejected') then
    r := r || array['A vendor bill (not rejected) is on this booking.'];
  end if;
  if exists (select 1 from public.agent_statement_bookings a where a.ff_shipment_id = p_id) or exists (select 1 from public.soa_lines l where l.ff_shipment_id = p_id) then
    r := r || array['The booking is on an agent statement or SOA.'];
  end if;
  if exists (select 1 from public.ff_shipments c where c.parent_id = p_id and c.deleted_at is null) then
    r := r || array['The booking is the parent of an LCL consolidation.'];
  end if;
  return r;
end $$;

-- 2. The one apply routine (Admin direct save and Admin approval both end here). Not callable by users.
create or replace function public._booking_reuse_apply(p_id uuid, p_new jsonb, p_reason text, p_req_by text, p_req_at timestamptz, p_approval uuid, p_direct boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  s public.ff_shipments%rowtype; v_old_status text; v_snap jsonb; v_me text; blockers text[]; k text; rec public.ff_shipments; v_sets text := ''; c record; r jsonb;
  v_party public.parties%rowtype; v_indian boolean; v_over jsonb; cp record; v_credit boolean := false;
  allowed text[] := array['customer_id','customer_name','booking_party_id','sales_owner_id','shipper','shipper_party_id','consignee','consignee_party_id','notify_party','notify_party_id',
    'origin','origin_port_id','port_of_loading','port_of_loading_id','destination','destination_port_id','incoterm','mode','booking_type','is_consol_parent','sell_amount','special_handling',
    'days_of_credit','commodity','hs_code','packages','package_type','gross_weight_kg','volume_m3','hazmat_status','vessel_name','voyage_no','vessel_id','voyage_id','pol_eta','pol_etd','pod_eta',
    'line_id','line_name','line_booking_no','agent_ref','agent_name','agent_booking_no','hbl_freight_terms','mbl_freight_terms','carrier_booking_ref','awb_no','airline','flight_no','chargeable_weight_kg'];
  kept text[] := array['id','tenant_id','ref','created_at','is_test','version','deleted_at','deleted_by','deleted_reason','parent_id','lc_v3','period_unlocked_at','period_unlocked_by','period_unlock_reason','reused_at'];
begin
  select * into s from public.ff_shipments where id = p_id and deleted_at is null for update;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  blockers := public.booking_reuse_blockers(p_id);
  if coalesce(array_length(blockers, 1), 0) > 0 then raise exception 'This booking cannot be reused. %', array_to_string(blockers, ' ') using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_new) is distinct from 'object' then raise exception 'The new booking details are missing.' using errcode = 'check_violation'; end if;
  for k in select jsonb_object_keys(p_new - 'rates') loop
    if not (k = any (allowed)) then raise exception 'Unknown booking field: %.', k using errcode = 'check_violation'; end if;
  end loop;
  -- the same required fields as a new booking
  if coalesce(p_new ->> 'mode', '') not in ('Sea FCL', 'Sea LCL', 'Air') then raise exception 'The mode must be Sea FCL, Sea LCL or Air.' using errcode = 'check_violation'; end if;
  if coalesce(p_new ->> 'booking_type', '') not in ('Import', 'Export') then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  if coalesce((p_new ->> 'is_consol_parent')::boolean, false) and p_new ->> 'mode' <> 'Sea LCL' then raise exception 'LCL consolidation is only for Sea LCL.' using errcode = 'check_violation'; end if;
  if not coalesce((p_new ->> 'is_consol_parent')::boolean, false) then
    if coalesce(trim(p_new ->> 'commodity'), '') = '' then raise exception 'Required: commodity.' using errcode = 'check_violation'; end if;
    if coalesce(trim(p_new ->> 'booking_party_id'), '') = '' and coalesce(trim(p_new ->> 'customer_name'), '') = '' then raise exception 'Choose the booking party.' using errcode = 'check_violation'; end if;
  end if;
  if coalesce(trim(p_new ->> 'origin'), '') = '' or coalesce(trim(p_new ->> 'port_of_loading'), '') = '' or coalesce(trim(p_new ->> 'destination'), '') = '' then
    raise exception 'Port of Receipt, Port of Loading and Port of Destination are required.' using errcode = 'check_violation';
  end if;
  if coalesce(p_new ->> 'sales_owner_id', '') = '' then raise exception 'Choose the sales owner.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  -- the same customer checks as a new booking: blacklisted, IEC/GSTIN before the first booking
  if coalesce(p_new ->> 'booking_party_id', '') <> '' then
    select * into v_party from public.parties where id = (p_new ->> 'booking_party_id')::uuid and tenant_id = s.tenant_id;
    if found then
      if lower(coalesce(v_party.status, '')) = 'blacklisted' then
        raise exception '% is blacklisted. A blacklisted customer cannot get a new booking.', coalesce(v_party.display_name, v_party.legal_name) using errcode = 'restrict_violation';
      end if;
      v_indian := coalesce(trim(v_party.country), '') = '' or v_party.country ~* '^(india|in|ind|bharat)$';
      if coalesce(trim(v_party.iec_gstin_waiver), '') = '' and not exists (select 1 from public.ff_shipments o where o.booking_party_id = v_party.id and o.id <> s.id and o.deleted_at is null) then
        if v_indian and (coalesce(trim(v_party.iec), '') = '' or coalesce(trim(v_party.gstin), '') = '') then
          raise exception 'IEC and GSTIN are needed before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        elsif not v_indian and (coalesce(trim(v_party.country), '') = '' or (coalesce(trim(v_party.tax_id), '') = '' and coalesce(trim(v_party.gstin), '') = '' and coalesce(trim(v_party.iec), '') = '')) then
          raise exception 'A foreign customer needs its country and its tax or company ID before the first booking. Admin can add the customer without them, with a reason.' using errcode = 'restrict_violation';
        end if;
      end if;
      v_over := public.customer_overdue(v_party.id);
    end if;
  end if;

  v_old_status := s.workflow_status;
  select name into v_me from public.profiles where id = auth.uid();
  -- the full snapshot of the old use: the booking row, containers, rate lines, vendor lines, legs, step dates, agent rates, DSR notes and the ticks
  v_snap := jsonb_build_object(
    'shipment', to_jsonb(s),
    'containers', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.ff_containers x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'rate_lines', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.ff_rate_lines x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'vendor_lines', coalesce((select jsonb_agg(to_jsonb(x)) from public.ff_vendor_lines x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'legs', coalesce((select jsonb_agg(to_jsonb(x) order by x.seq) from public.ff_legs x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'step_dates', coalesce((select jsonb_agg(to_jsonb(x)) from public.ff_step_dates x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'agent_rates', coalesce((select jsonb_agg(to_jsonb(x)) from public.ff_agent_rates x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'dsr_archive', coalesce((select jsonb_agg(to_jsonb(x)) from public.ff_dsr_archive x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'dsr_finance', coalesce((select jsonb_agg(to_jsonb(x)) from public.ff_dsr_finance x where x.ff_shipment_id = p_id), '[]'::jsonb),
    'lifecycle_ticks', coalesce((select jsonb_agg(to_jsonb(x) order by x.ticked_at) from public.ff_lifecycle_ticks x where x.ff_shipment_id = p_id and x.unticked_at is null), '[]'::jsonb));

  perform set_config('app.ff_flag', '1', true);
  perform set_config('app.key_change', '1', true);
  -- containers, rate lines, vendor lines (only rejected bills can exist), legs, step dates, agent rates, DSR notes: cleared (all kept in the snapshot)
  update public.vendor_bills set vendor_line_id = null where ff_shipment_id = p_id and vendor_line_id is not null;
  delete from public.ff_containers where ff_shipment_id = p_id;
  delete from public.ff_rate_lines where ff_shipment_id = p_id;
  delete from public.ff_vendor_lines where ff_shipment_id = p_id;
  delete from public.ff_legs where ff_shipment_id = p_id;
  delete from public.ff_step_dates where ff_shipment_id = p_id;
  delete from public.ff_agent_rates where ff_shipment_id = p_id;
  delete from public.ff_dsr_archive where ff_shipment_id = p_id;
  delete from public.ff_dsr_finance where ff_shipment_id = p_id;
  -- lifecycle ticks are un-ticked (never deleted), as the old reuse did
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Admin'), untick_reason = 'Booking reused'
   where ff_shipment_id = p_id and unticked_at is null;

  -- every other booking column goes back to its empty default; the new values from the form go in
  rec := jsonb_populate_record(null::public.ff_shipments, p_new - 'rates');
  for c in select column_name, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'ff_shipments' order by ordinal_position loop
    if c.column_name = any (kept) then continue; end if;
    if p_new ? c.column_name then v_sets := v_sets || format('%I = ($1).%I, ', c.column_name, c.column_name);
    elsif c.is_nullable = 'NO' and c.column_default is null then continue;
    else v_sets := v_sets || format('%I = default, ', c.column_name);
    end if;
  end loop;
  v_sets := v_sets || 'reused_at = now()';
  perform set_config('app.lifecycle_apply', '1', true);
  execute 'update public.ff_shipments set ' || v_sets || ' where id = $2' using rec, p_id;
  perform set_config('app.lifecycle_apply', '', true);

  -- the credit gate of a new booking: a customer over the limit puts the booking on credit hold
  select * into cp from public.credit_position(public.try_uuid(p_new ->> 'booking_party_id'), s.tenant_id);
  if coalesce(cp.over_limit, false) and not s.is_test then
    update public.ff_shipments set credit_hold = true, workflow_status = 'On Hold' where id = p_id;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (s.tenant_id, 'credit_hold', p_id::text, s.ref,
            'Credit hold ' || s.ref || ': unpaid INR ' || round(coalesce(cp.used_inr, 0)) || case when cp.limit_inr is null then ' on a cash-in-advance account' else ' is over the limit of INR ' || round(cp.limit_inr) end,
            coalesce(v_me, 'System (credit gate)'), 'Pending',
            jsonb_build_object('creditHoldTable', 'ff_shipments', 'creditHoldId', p_id, 'unpaidInr', round(coalesce(cp.used_inr, 0)), 'limitInr', round(cp.limit_inr)));
    v_credit := true;
  end if;
  if v_over is not null and (v_over ->> 'count')::int > 0 then update public.ff_shipments set overdue_at_creation = v_over || jsonb_build_object('at', now()) where id = p_id; end if;

  -- the new sell lines typed in the form
  for r in select * from jsonb_array_elements(coalesce(p_new -> 'rates', '[]'::jsonb)) loop
    insert into public.ff_rate_lines (tenant_id, ff_shipment_id, item_id, item_name, sac_hsn, quantity, unit, currency, sell_rate)
    values (s.tenant_id, p_id, nullif(r ->> 'item_id', '')::uuid, coalesce(r ->> 'item_name', ''), nullif(r ->> 'sac_hsn', ''), coalesce(nullif(r ->> 'quantity', '')::numeric, 1), coalesce(nullif(r ->> 'unit', ''), 'NOS'),
            coalesce(nullif(r ->> 'currency', ''), 'INR'), coalesce(nullif(r ->> 'sell_rate', '')::numeric, 0));
  end loop;
  perform set_config('app.ff_flag', '', true);
  perform set_config('app.key_change', '', true);

  perform public.ff_recompute_lifecycle(p_id);
  insert into public.ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by, approved_by_name, requested_by_name, requested_at, approval_id, applied_directly)
  values (s.tenant_id, p_id, v_snap, p_new, trim(p_reason), auth.uid(), coalesce(v_me, 'Admin'), p_req_by, p_req_at, p_approval, p_direct);
end $$;
revoke all on function public._booking_reuse_apply(uuid, jsonb, text, text, timestamptz, uuid, boolean) from public, anon, authenticated;

-- 3. The button. Admin: applied at once. Staff with the tick: a request for an Admin.
create or replace function public.reuse_booking(p_id uuid, p_new jsonb, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; blockers text[]; v_old jsonb; v_me text;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) then raise exception 'Reuse booking is only for RKS bookings.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate('rb.reuse.use', false) then raise exception 'You do not have access to reuse a booking. Ask an Admin to tick "Reuse booking" for you.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  blockers := public.booking_reuse_blockers(p_id);
  if coalesce(array_length(blockers, 1), 0) > 0 then raise exception 'This booking cannot be reused. %', array_to_string(blockers, ' ') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public._admin_in(s.tenant_id) then
    perform public._booking_reuse_apply(p_id, p_new, p_reason, v_me, now(), null, true);
    return 'applied';
  end if;
  v_old := jsonb_build_object('customer_name', s.customer_name, 'booking_type', s.booking_type, 'mode', s.mode, 'origin', s.origin, 'port_of_loading', s.port_of_loading, 'destination', s.destination,
                              'commodity', s.commodity, 'line_name', s.line_name, 'agent_name', s.agent_name, 'vessel_name', s.vessel_name, 'voyage_no', s.voyage_no);
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_reuse', p_id::text, s.ref, 'Reuse booking ' || s.ref || ': ' || trim(p_reason), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('old', v_old,
            'new', jsonb_build_object('customer_name', p_new ->> 'customer_name', 'booking_type', p_new ->> 'booking_type', 'mode', p_new ->> 'mode', 'origin', p_new ->> 'origin', 'port_of_loading', p_new ->> 'port_of_loading',
                                      'destination', p_new ->> 'destination', 'commodity', p_new ->> 'commodity', 'line_name', p_new ->> 'line_name', 'agent_name', p_new ->> 'agent_name', 'vessel_name', p_new ->> 'vessel_name', 'voyage_no', p_new ->> 'voyage_no'),
            'row', p_new, 'reason', trim(p_reason)));
  return 'requested';
end $$;

-- 4. The Admin's approval of a request (replaces the old one; an old-format request without the full form is refused).
create or replace function public.approve_booking_reuse(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_reuse' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a reuse.' using errcode = 'insufficient_privilege'; end if;
  if a.payload -> 'row' is null then raise exception 'This request was made with the old form and has no full booking details. Decline it and ask for a new Reuse booking.' using errcode = 'restrict_violation'; end if;
  perform public._booking_reuse_apply(a.entity_id::uuid, a.payload -> 'row', a.payload ->> 'reason', a.requested_by, a.requested_at, p_approval, false);
  select name into v_me from public.profiles where id = auth.uid();
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;

revoke all on function public.booking_reuse_blockers(uuid), public.reuse_booking(uuid, jsonb, text), public.approve_booking_reuse(uuid) from public, anon;
grant execute on function public.booking_reuse_blockers(uuid), public.reuse_booking(uuid, jsonb, text), public.approve_booking_reuse(uuid) to authenticated;
commit;
