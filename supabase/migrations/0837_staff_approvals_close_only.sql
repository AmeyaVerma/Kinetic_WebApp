-- 0837 (M5, Siddharth 184; covers 128, 129, 170): RKS staff approvals keep only "close a booking".
-- RKS ONLY (is_rks_tenant). Kinetic and Fedrex keep every approval they have today. Admins unchanged.
-- Part 1 of 184 (bookings and masters). The invoice side, vendor bill variance and BL amendment follow once DEV 27's Finance merge is on main.
--
-- Staff now do directly (no approval):
--   booking changes (booking party, POL, POD, line, Import/Export, incoterm)        guard_ff_booking_edit + request_booking_change
--   new master entries and master edits (parties, agents, vessels, voyages, ports)    rks_master_add, rks_add_customer_or_agent, route_master_change, tg_parties_staff_add_pending
--   hazardous cargo                                                                 ff_hazardous_approval
--   hold, resume, reopen a closed booking                                           set_ff_flag, request_booking_hold, request_booking_resume, request_booking_reopen
-- Admin only, staff cannot ask:
--   detention waiver, agent agreed charges, sending a loss-making quotation (margin) request_detention_waiver_release, request_agent_charge_change, submit_quotation
-- Still needs an Admin: closing a booking (request_booking_close, unchanged).
-- Each function is today's live text with only the marked lines changed (-- 0837).

-- A. booking fields: RKS staff edit them directly
create or replace function public.guard_ff_booking_edit()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare o jsonb; n jsonb; free_keys text[] := array['shipper','shipper_party_id','consignee','consignee_party_id','notify_party','notify_party_id','origin','origin_port_id',
  'vessel_name','voyage_no','pol_eta','pol_etd','pod_eta','line_booking_no'];
  shipment_keys text[] := array['commodity','hs_code','packages','package_type','gross_weight_kg','volume_m3','line_booking_no','agent_ref','agent_name','agent_contact',
      'hbl_freight_terms','mbl_freight_terms','mbl_no','carrier_booking_ref','surveyor_name','empty_container_yard_origin','hbl_no','igm_no','igm_date','igm_item_no','free_days','net_weight_kg','bl_date'];
begin
  if auth.uid() is null or public.auth_role() = 'admin' then return new; end if;
  if coalesce(current_setting('app.key_change', true), '') = '1' then return new; end if;
  if public.is_rks_tenant(new.tenant_id) and public.acc_gate('rb.shipment.use', false) then return new; end if; -- 0837: RKS staff with booking edit change these directly
  o := jsonb_build_object('customer_id',old.customer_id,'customer_name',old.customer_name,'booking_party_id',old.booking_party_id,
    'shipper',old.shipper,'shipper_party_id',old.shipper_party_id,'consignee',old.consignee,'consignee_party_id',old.consignee_party_id,
    'notify_party',old.notify_party,'notify_party_id',old.notify_party_id,'origin',old.origin,'origin_port_id',old.origin_port_id,
    'port_of_loading',old.port_of_loading,'port_of_loading_id',old.port_of_loading_id,'destination',old.destination,'destination_port_id',old.destination_port_id,
    'incoterm',old.incoterm,'booking_type',old.booking_type,'commodity',old.commodity,'hs_code',old.hs_code,'packages',old.packages,'package_type',old.package_type,
    'gross_weight_kg',old.gross_weight_kg,'volume_m3',old.volume_m3,'vessel_name',old.vessel_name,'voyage_no',old.voyage_no,
    'pol_eta',old.pol_eta,'pol_etd',old.pol_etd,'pod_eta',old.pod_eta,'line_id',old.line_id,'line_name',old.line_name,'line_booking_no',old.line_booking_no,
    'agent_ref',old.agent_ref,'agent_name',old.agent_name,'agent_contact',old.agent_contact,'hbl_freight_terms',old.hbl_freight_terms,'mbl_freight_terms',old.mbl_freight_terms,
    'mode',old.mode,'mbl_no',old.mbl_no,'carrier_booking_ref',old.carrier_booking_ref,'surveyor_name',old.surveyor_name,'empty_container_yard_origin',old.empty_container_yard_origin,
    'hbl_no',old.hbl_no,'igm_no',old.igm_no,'igm_date',old.igm_date,'igm_item_no',old.igm_item_no,'free_days',old.free_days,'net_weight_kg',old.net_weight_kg,'bl_date',old.bl_date);
  n := jsonb_build_object('customer_id',new.customer_id,'customer_name',new.customer_name,'booking_party_id',new.booking_party_id,
    'shipper',new.shipper,'shipper_party_id',new.shipper_party_id,'consignee',new.consignee,'consignee_party_id',new.consignee_party_id,
    'notify_party',new.notify_party,'notify_party_id',new.notify_party_id,'origin',new.origin,'origin_port_id',new.origin_port_id,
    'port_of_loading',new.port_of_loading,'port_of_loading_id',new.port_of_loading_id,'destination',new.destination,'destination_port_id',new.destination_port_id,
    'incoterm',new.incoterm,'booking_type',new.booking_type,'commodity',new.commodity,'hs_code',new.hs_code,'packages',new.packages,'package_type',new.package_type,
    'gross_weight_kg',new.gross_weight_kg,'volume_m3',new.volume_m3,'vessel_name',new.vessel_name,'voyage_no',new.voyage_no,
    'pol_eta',new.pol_eta,'pol_etd',new.pol_etd,'pod_eta',new.pod_eta,'line_id',new.line_id,'line_name',new.line_name,'line_booking_no',new.line_booking_no,
    'agent_ref',new.agent_ref,'agent_name',new.agent_name,'agent_contact',new.agent_contact,'hbl_freight_terms',new.hbl_freight_terms,'mbl_freight_terms',new.mbl_freight_terms,
    'mode',new.mode,'mbl_no',new.mbl_no,'carrier_booking_ref',new.carrier_booking_ref,'surveyor_name',new.surveyor_name,'empty_container_yard_origin',new.empty_container_yard_origin,
    'hbl_no',new.hbl_no,'igm_no',new.igm_no,'igm_date',new.igm_date,'igm_item_no',new.igm_item_no,'free_days',new.free_days,'net_weight_kg',new.net_weight_kg,'bl_date',new.bl_date);
  if public.acc_gate('rb.shipment.use', false) and public.auth_role() is distinct from 'admin' then
    free_keys := free_keys || shipment_keys || array['mode'];
  else
    free_keys := free_keys || array['mbl_no'];
  end if;
  o := o - free_keys; n := n - free_keys;
  if o is distinct from n then
    raise exception 'This field needs an Admin''s approval. Send a booking change request (field, new value, reason).' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $function$;

-- B. a change request on RKS is applied at once (older screens still call it)
create or replace function public.request_booking_change(p_id uuid, p_changes jsonb, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; k text; v_old jsonb := '{}'::jsonb; v_row jsonb; r public.ff_shipments%rowtype;
  allowed text[] := array['booking_type','incoterm','customer_name','booking_party_id','port_of_loading','port_of_loading_id','destination','destination_port_id','line_name','line_id'];
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (allowed)) then raise exception '% cannot be changed this way.', k using errcode = 'restrict_violation'; end if;
  end loop;
  -- 0837: RKS staff with booking edit: applied directly, no approval
  if public.is_rks_tenant(s.tenant_id) and public.acc_gate('rb.shipment.use', public.auth_role() = 'admin') then
    r := jsonb_populate_record(s, p_changes);
    update public.ff_shipments set booking_type = r.booking_type, incoterm = r.incoterm, customer_name = r.customer_name, booking_party_id = r.booking_party_id,
           port_of_loading = r.port_of_loading, port_of_loading_id = r.port_of_loading_id, destination = r.destination, destination_port_id = r.destination_port_id,
           line_name = r.line_name, line_id = r.line_id
     where id = p_id;
    return;
  end if;
  v_row := to_jsonb(s);
  for k in select jsonb_object_keys(p_changes) loop v_old := v_old || jsonb_build_object(k, v_row -> k); end loop;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_change', p_id::text, s.ref, 'Change on ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending',
          jsonb_build_object('old', v_old, 'new', p_changes, 'reason', trim(p_reason)));
end $function$;

-- C. resume: RKS staff with Hold access resume directly
create or replace function public.set_ff_flag(p_id uuid, p_flag text, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_open text;
begin
  if not public.acc_gate_any(array['rb.hold.use','rb.cancel.use'], false) or (p_flag = 'hold' and not public.acc_gate('rb.hold.use', false)) then raise exception 'You do not have access to change a booking flag. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_flag in ('hold', 'cancel') and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_flag in ('cancel', 'uncancel') and not public.acc_gate('rb.cancel.use', false) then raise exception 'You do not have access to cancel a booking. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if p_flag = 'unhold' and public.auth_role() <> 'admin'
     and not (public.is_rks_tenant(s.tenant_id) and public.acc_gate('rb.hold.use', false)) then -- 0837
    raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('app.ff_flag', '1', true);
  if p_flag = 'hold' then
    update public.ff_shipments set on_hold = true, hold_reason = trim(p_reason) where id = p_id;
  elsif p_flag = 'unhold' then
    update public.ff_shipments set on_hold = false, hold_reason = null where id = p_id;
  elsif p_flag = 'cancel' then
    select string_agg(coalesce(i.erp_ref, i.invoice_no, i.id::text), ', ') into v_open from public.invoices i
     where i.ff_shipment_id = p_id and i.deleted_at is null and i.doc_kind <> 'Credit Note' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Credited') and i.paid_at is null;
    if v_open is not null then raise exception 'Open invoices must be credited or cancelled first: %.', v_open using errcode = 'restrict_violation'; end if;
    update public.ff_shipments set workflow_status = 'Cancelled', cancelled_reason = trim(p_reason), cancelled_at = now() where id = p_id;
  elsif p_flag = 'uncancel' then
    raise exception 'A cancelled booking is not reopened here. Use "Reuse for another booking" (an Admin approves it); the number is kept.' using errcode = 'restrict_violation';
  else raise exception 'Unknown flag.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.ff_flag', '', true);
end $function$;

-- D. hold / resume requests on RKS apply at once (screens not yet updated still call these)
create or replace function public.request_booking_hold(p_id uuid, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype;
begin
  if not public.acc_gate('rb.hold.use', false) then raise exception 'You do not have access to hold a booking. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if s.on_hold then raise exception 'This booking is already on hold.' using errcode = 'restrict_violation'; end if;
  if public.is_rks_tenant(s.tenant_id) then perform public.set_ff_flag(p_id, 'hold', p_reason); return; end if; -- 0837
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_hold' and a.entity_id = p_id::text and a.status = 'Pending') then raise exception 'A hold request is already waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_hold', p_id::text, s.ref, 'Hold booking ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
end $function$;

create or replace function public.request_booking_resume(p_id uuid, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not s.on_hold then raise exception 'This booking is not on hold.' using errcode = 'restrict_violation'; end if;
  if public.is_rks_tenant(s.tenant_id) then perform public.set_ff_flag(p_id, 'unhold', null); return; end if; -- 0837
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_resume' and a.entity_id = p_id::text and a.status = 'Pending') then raise exception 'A resume request is already waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_resume', p_id::text, s.ref, 'Resume booking ' || s.ref || coalesce(': ' || nullif(trim(p_note), ''), ''), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('note', p_note, 'held_for', s.hold_reason));
end $function$;

-- E. reopen a closed booking: RKS staff reopen directly (closing still needs an Admin)
create or replace function public.request_booking_reopen(p_ff uuid, p_reason text, p_hours integer)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_me text;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.ff_rules_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_booking_locked(p_ff) then raise exception 'This booking is not closed.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_hours is not null and (p_hours < 1 or p_hours > 720) then raise exception 'Choose between 1 and 720 hours, or leave it empty for "until closed again".' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' or (public.is_rks_tenant(s.tenant_id) and public.acc_gate('rb.shipment.use', false)) then -- 0837
    perform set_config('app.booking_close', '1', true);
    update public.ff_shipments set reopen_until = case when p_hours is null then 'infinity'::timestamptz else now() + make_interval(hours => p_hours) end where id = p_ff;
    perform set_config('app.booking_close', '', true);
    perform public.audit_event('BOOKING_REOPENED', 'ff_shipments', p_ff, jsonb_build_object('by', v_me, 'reason', trim(p_reason), 'hours', p_hours));
    return 'reopened';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_reopen' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'An edit request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_reopen', p_ff::text, s.ref,
          'Edit closed booking ' || coalesce(s.ref, '') || ' ' || case when p_hours is null then 'until closed again' else 'for ' || p_hours || ' h' end || ' (' || trim(p_reason) || ')',
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('reason', trim(p_reason), 'hours', p_hours));
  return 'requested';
end $function$;

-- F. master edits: RKS staff with access to that master change it directly
create or replace function public.route_master_change()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_me text; v_label text;
begin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_table_name in ('sea_ports','air_ports','icds','sea_port_terminals','vessels','vessel_voyages','lines','vendors','package_types','container_types','units_of_measurement','currencies',
                       'master_banks','master_payment_terms','master_incoterms')
     and public.ff_rules_tenant(coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()))
     and not public.master_tab(tg_table_name) then
    raise exception 'new row violates row-level security policy for table "%"', tg_table_name using errcode = '42501';
  end if;
  if public.is_rks_tenant(coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id())) then -- 0837: RKS staff, no approval
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(v_row ->> 'name', v_row ->> 'legal_name', v_row ->> 'label', v_row ->> 'doc_type', v_row ->> 'code', v_row ->> 'id');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()), 'master_change', coalesce(v_row ->> 'id', ''), v_label,
          initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' ') || ': ' || coalesce(v_label, ''),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('table', tg_table_name, 'op', tg_op, 'old', v_old, 'new', v_new));
  if tg_op = 'UPDATE' then return old; end if;
  return null;
end $function$;

-- G. a customer added by RKS staff is usable at once by everyone (no pending)
create or replace function public.tg_parties_staff_add_pending()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  -- 0837 (Siddharth 184): RKS staff add parties directly; this trigger only ever ran for RKS, so it now leaves the row as it is
  return new;
end $function$;

-- H. new master entries from a booking or the Customers / Agents pages: no pending on RKS
create or replace function public.rks_master_add(p_table text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text; v_ctry text;
  v_pending boolean; -- 0837
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate_any(array['rb.shipment.add_master.use'] || coalesce(public.master_keys(p_table), array[]::text[]), v_role = 'admin') then raise exception 'You have not been given permission to add new master entries.' using errcode = 'insufficient_privilege'; end if;
  if p_table not in ('lines', 'vessels', 'vessel_voyages', 'sea_ports', 'air_ports', 'package_types', 'container_types', 'parties') then
    raise exception 'That master cannot be added to from here.' using errcode = 'restrict_violation';
  end if;
  v_pending := v_role <> 'admin' and not public.is_rks_tenant(v_ten); -- 0837: RKS staff, no approval
  select name into v_me from public.profiles where id = auth.uid();
  if p_table = 'parties' then
    v_name := nullif(trim(coalesce(p_values ->> 'name', '')), '');
    if v_name is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
    v_ctry := nullif(trim(coalesce(p_values ->> 'country', '')), '');
    p_values := jsonb_build_object('legal_name', v_name, 'display_name', v_name, 'country', v_ctry,
      'party_type', case when v_ctry is null or v_ctry ~* '^(india|in|ind|bharat)$' then 'Local' else 'Overseas' end,
      'roles', coalesce(p_values -> 'roles', '["Customer"]'::jsonb),
      'remarks', 'Added from a booking on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' by ' || coalesce(v_me, 'staff') || '. Details (address, IEC / GSTIN or tax ID) still to be completed.');
  end if;
  if p_table = 'package_types' then
    v_name := nullif(upper(trim(coalesce(p_values ->> 'code', ''))), '');
    if v_name is null then raise exception 'A package type is required.' using errcode = 'check_violation'; end if;
    p_values := p_values || jsonb_build_object('code', v_name, 'name', coalesce(nullif(trim(coalesce(p_values ->> 'name', '')), ''), v_name), 'is_custom', true, 'active', true);
  end if;
  v_vals := (coalesce(p_values, '{}'::jsonb) - 'id' - 'tenant_id' - 'created_at') || jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten) || case when v_pending then jsonb_build_object('pending_by', auth.uid()) else '{}'::jsonb end;
  v_name := coalesce(v_vals ->> 'name', v_vals ->> 'voyage', v_vals ->> 'display_name');
  if coalesce(trim(v_name), '') = '' then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  if p_table = 'vessel_voyages' and not exists (select 1 from public.vessels where id = (v_vals ->> 'vessel_id')::uuid) then
    raise exception 'Pick the vessel first.' using errcode = 'check_violation';
  end if;
  select string_agg(quote_ident(c.column_name), ', ') into v_cols
    from information_schema.columns c where c.table_schema = 'public' and c.table_name = p_table and v_vals ? c.column_name;
  perform set_config('app.master_change_apply', '1', true);
  execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) returning to_jsonb(%I.*)', p_table, v_cols, v_cols, p_table, p_table)
    into v_row using v_vals;
  perform set_config('app.master_change_apply', '', true);
  if v_pending then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_row ->> 'id', v_name,
            'New ' || replace(replace(p_table, '_', ' '), 'vessel voyages', 'voyage') || ': ' || v_name || ' (waiting for approval; only the person who added it can use it)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', p_table, 'id', v_row ->> 'id', 'name', v_name, 'row', v_row));
  end if;
  return (v_row || jsonb_build_object('pending', v_pending)) || case when p_table = 'parties' then jsonb_build_object('name', v_name) else '{}'::jsonb end;
end $function$;

create or replace function public.rks_add_customer_or_agent(p_kind text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_row jsonb; v_id uuid := gen_random_uuid();
  v_tbl text; v_key text; v_name text; v_ctry text; v_ptype text; v_pending boolean; v_nice text;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_kind = 'customer' then v_tbl := 'parties'; v_key := 'cust.add.use'; v_nice := 'customer';
  elsif p_kind = 'agent' then v_tbl := 'agents'; v_key := 'agents.add.use'; v_nice := 'agent';
  else raise exception 'That cannot be added from here.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate(v_key, v_role = 'admin') then raise exception 'You have not been given permission to add a new %.', v_nice using errcode = 'insufficient_privilege'; end if;
  v_pending := v_role <> 'admin' and not public.is_rks_tenant(v_ten); -- 0837: RKS staff, no approval
  select name into v_me from public.profiles where id = auth.uid();
  p_values := coalesce(p_values, '{}'::jsonb);
  v_name := nullif(trim(coalesce(p_values ->> case when p_kind = 'customer' then 'legal_name' else 'name' end, '')), '');
  if v_name is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  v_ctry := nullif(trim(coalesce(p_values ->> 'country', '')), '');
  perform set_config('app.master_change_apply', '1', true);
  if p_kind = 'customer' then
    v_ptype := case when p_values ->> 'party_type' in ('Local', 'Overseas') then p_values ->> 'party_type'
                    when v_ctry is null or v_ctry ~* '^(india|in|ind|bharat)$' then 'Local' else 'Overseas' end;
    insert into public.parties (id, tenant_id, legal_name, display_name, party_type, roles, city, country, pan, gstin, iec, email, phone, remarks, pending_by)
    values (v_id, v_ten, v_name, v_name, v_ptype, array['Customer'], nullif(trim(coalesce(p_values ->> 'city', '')), ''), v_ctry,
            nullif(upper(trim(coalesce(p_values ->> 'pan', ''))), ''), nullif(upper(trim(coalesce(p_values ->> 'gstin', ''))), ''), nullif(upper(trim(coalesce(p_values ->> 'iec', ''))), ''),
            nullif(trim(coalesce(p_values ->> 'email', '')), ''), nullif(trim(coalesce(p_values ->> 'phone', '')), ''),
            'Added from the Customers page on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' by ' || coalesce(v_me, 'staff') || '.',
            case when v_pending then auth.uid() end);
    select to_jsonb(p.*) into v_row from public.parties p where p.id = v_id;
  else
    if exists (select 1 from public.agents a where a.tenant_id = v_ten and lower(trim(a.name)) = lower(v_name)) then
      perform set_config('app.master_change_apply', '', true);
      raise exception 'That agent is already in the master.' using errcode = 'unique_violation';
    end if;
    insert into public.agents (id, tenant_id, name, code, country, city, status, review_status, pending_by)
    values (v_id, v_ten, v_name, nullif(trim(coalesce(p_values ->> 'code', '')), ''), v_ctry, nullif(trim(coalesce(p_values ->> 'city', '')), ''),
            'Active', 'Needs review', case when v_pending then auth.uid() end);
    select to_jsonb(a.*) into v_row from public.agents a where a.id = v_id;
  end if;
  perform set_config('app.master_change_apply', '', true);
  if v_pending then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_id::text, v_name,
            'New ' || v_nice || ': ' || v_name || ' (waiting for approval; only the person who added it can see it)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', v_tbl, 'id', v_id::text, 'name', v_name, 'row', v_row));
  end if;
  return v_row || jsonb_build_object('pending', v_pending);
end $function$;

-- I. hazardous cargo: no approval on RKS
create or replace function public.ff_hazardous_approval()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.hazmat_status = 'Haz' and (tg_op = 'INSERT' or old.hazmat_status is distinct from 'Haz')
     and public.ff_rules_tenant(new.tenant_id) and not public.is_rks_tenant(new.tenant_id) then -- 0837
    insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
    values (new.tenant_id, 'hazardous_cargo', new.id::text, null, new.ref, 'Hazardous cargo on ' || new.ref || ': ' || coalesce(new.commodity, ''),
            coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('ff_shipment_id', new.id, 'un_number', new.un_number, 'imo_class', new.imo_class));
  end if;
  return null;
end $function$;

-- J. Admin only on RKS: detention waiver, agent agreed charges, loss-making quotation
create or replace function public.request_detention_waiver_release(p_ref text, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_me text; v_ref text := nullif(trim(p_ref), ''); s public.ff_shipments%rowtype;
begin
  if not (public.is_admin() or public.can('detention.waive_request.use') or public.can_write_documents() or public.can_write_accounts() or public.can_write_ff()) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837
    raise exception 'Detention waivers are Admin only.' using errcode = 'insufficient_privilege';
  end if;
  if v_ref is null or coalesce(trim(p_reason), '') = '' then raise exception 'A booking reference and a reason are required.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where ref = v_ref and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if exists (select 1 from public.approvals where entity_type = 'detention_waiver_early' and entity_id = s.id::text and status = 'Pending') then
    raise exception 'A request for this booking is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'detention_waiver_early', s.id::text, s.ref, 'Release the detention waiver early on ' || s.ref || ': ' || trim(p_reason), coalesce(v_me, 'User'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
end $function$;

create or replace function public.request_agent_charge_change(p_agent uuid, p_op text, p_charge uuid, p_row jsonb, p_reason text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare a public.agents%rowtype; v_me text; v_id uuid; v_old jsonb; v_label text;
begin
  if not public.acc_gate('agents.agreement.request_change.use', public.is_admin()) then raise exception 'Only an Admin can ask to change agreed charges.' using errcode = 'insufficient_privilege'; end if;
  if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837
    raise exception 'Agent agreed charges are Admin only.' using errcode = 'insufficient_privilege';
  end if;
  if p_op not in ('INSERT', 'UPDATE', 'DELETE') then raise exception 'Unknown change.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for the change.' using errcode = 'restrict_violation'; end if;
  select * into a from public.agents where id = p_agent and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if p_op <> 'DELETE' then
    if coalesce(trim(p_row ->> 'charge'), '') = '' then raise exception 'The charge name is required.' using errcode = 'check_violation'; end if;
    if coalesce((p_row ->> 'rate')::numeric, -1) < 0 then raise exception 'The rate is required and cannot be negative.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'valid_from', '') = '' then raise exception 'Valid from is required.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'valid_to', '') <> '' and (p_row ->> 'valid_to')::date < (p_row ->> 'valid_from')::date then raise exception 'Valid to cannot be before valid from.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'currency', '') !~ '^[A-Z]{3}$' then raise exception 'The currency is a 3-letter code, for example USD.' using errcode = 'check_violation'; end if;
  end if;
  if p_op <> 'INSERT' then
    select to_jsonb(c) into v_old from public.agent_agreed_charges c where c.id = p_charge and c.agent_id = p_agent;
    if v_old is null then raise exception 'That charge line does not exist.' using errcode = 'no_data_found'; end if;
  end if;
  if exists (select 1 from public.approvals where entity_type = 'agent_charges' and entity_id = p_agent::text and status = 'Pending') then
    raise exception 'A change to this agent''s charges is already waiting for a second Admin.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(p_row ->> 'charge', v_old ->> 'charge');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (a.tenant_id, 'agent_charges', p_agent::text, a.name,
          'Agreed charges, ' || a.name || ': ' || case p_op when 'INSERT' then 'add ' when 'UPDATE' then 'change ' else 'remove ' end || coalesce(v_label, 'a line'),
          coalesce(v_me, 'Admin'), auth.uid(), 'Pending',
          jsonb_build_object('agentChargeChange', true, 'agent_id', p_agent, 'op', p_op, 'charge_id', p_charge, 'row', p_row, 'old', v_old, 'reason', trim(p_reason)))
  returning id into v_id;
  return v_id;
end $function$;

create or replace function public.submit_quotation(p_id uuid)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare q public.quotations%rowtype; v_sell numeric; v_cost numeric; v_margin numeric; v_me text; v_aid uuid; v_status text;
begin
  if not public.can_write_ff() then raise exception 'You cannot send a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Draft' then raise exception 'Only a draft quotation can be sent.' using errcode = 'restrict_violation'; end if;
  if q.valid_until is null or q.valid_until < current_date then raise exception 'Set a validity date that has not passed.' using errcode = 'restrict_violation'; end if;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0), coalesce(sum(amount) filter (where kind = 'cost'), 0) into v_sell, v_cost from public.quotation_lines where quotation_id = q.id;
  if v_sell <= 0 then raise exception 'Add at least one sell line with an amount.' using errcode = 'restrict_violation'; end if;
  v_margin := round((v_sell - v_cost) / v_sell * 100, 2);
  if v_margin < 0 and public.is_rks_tenant(q.tenant_id) and not public.is_admin() then -- 0837: quotation margin is Admin only on RKS
    raise exception 'This quotation loses money (margin % percent). Only an Admin can send it.', v_margin using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.quotation_apply', '1', true);
  if v_margin < 0 and not (public.is_rks_tenant(q.tenant_id) and public.is_admin()) then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (q.tenant_id, 'quotation_margin', q.id::text, q.quote_no, 'Quotation ' || q.quote_no || ' is loss-making (margin ' || v_margin || '%)', coalesce(v_me, 'Staff'), 'Pending',
            jsonb_build_object('quotationId', q.id, 'margin', v_margin))
    returning id into v_aid;
    update public.quotations set status = 'Awaiting approval', margin_pct = v_margin, approval_id = v_aid where id = q.id;
    v_status := 'Awaiting approval';
  else
    update public.quotations set status = 'Sent', margin_pct = v_margin where id = q.id;
    v_status := 'Sent';
  end if;
  perform set_config('app.quotation_apply', '', true);
  return v_status;
end $function$;
