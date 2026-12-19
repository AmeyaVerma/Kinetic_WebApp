-- 0220: F3d Shipment details editable by staff, key fields by approval (brief RKS_F3_BOOKING_CHANGES, K5). NOT APPLIED: waits for Ameya's yes.
--  * FREE fields (shipper, consignee, notify party, port of receipt, vessel, voyage, POL ETD/ETA, POD ETA, line's booking no., MBL no.) can be saved by any
--    internal role; the shared audit trigger already writes old -> new, who and when to History.
--  * KEY fields (Import/Export, Incoterm, Booking party, POL, POD, Shipping line) can be changed directly only by an Admin. Anyone else raises a
--    "Booking change" approval (request_booking_change); the old value stays until an Admin approves (approve_booking_change). Reject keeps the old value
--    and the existing reject path tells the requester why.
--  * After an invoice exists, a key-field change needs a reason (edit_reason) even for an Admin; an approved change uses the requester's reason.
--  * Lifecycle template: switching Import/Export is already confirmed in the app and only an Admin can do it directly.

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete',
  'booking_resume','booking_reuse','agent_charges','soa_reopen','soa_no_carry','invoice_note','detention_waiver_early','do_release','booking_change']));

-- the old gate: Documentation and Admin only. New gate: everyone internal may change the free fields; key fields are Admin-only unless approved.
create or replace function public.guard_ff_booking_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o jsonb; n jsonb; free_keys text[] := array['shipper','shipper_party_id','consignee','consignee_party_id','notify_party','notify_party_id','origin','origin_port_id',
  'vessel_name','voyage_no','pol_eta','pol_etd','pod_eta','line_booking_no'];
begin
  if auth.uid() is null or public.auth_role() = 'admin' then return new; end if;
  if coalesce(current_setting('app.key_change', true), '') = '1' then return new; end if;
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
  if public.auth_role() = 'documentation' then
    -- Documentation keeps every non-key field it had before; only the key fields below need an approval
    free_keys := free_keys || array['customer_id','commodity','hs_code','packages','package_type','gross_weight_kg','volume_m3','line_booking_no','agent_ref','agent_name','agent_contact',
      'hbl_freight_terms','mbl_freight_terms','mbl_no','carrier_booking_ref','surveyor_name','empty_container_yard_origin','hbl_no','igm_no','igm_date','igm_item_no','free_days','net_weight_kg','bl_date'];
  else
    free_keys := free_keys || array['mbl_no'];
  end if;
  o := o - free_keys; n := n - free_keys;
  if o is distinct from n then
    raise exception 'This field needs an Admin''s approval. Send a booking change request (field, new value, reason).' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

-- a key change on a booking that already has an invoice needs a reason, whoever makes it
create or replace function public.guard_ff_key_after_invoice() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return new; end if;
  if (new.booking_type, new.incoterm, new.booking_party_id, new.port_of_loading_id, new.port_of_loading, new.destination_port_id, new.destination, new.line_id, new.line_name)
     is not distinct from (old.booking_type, old.incoterm, old.booking_party_id, old.port_of_loading_id, old.port_of_loading, old.destination_port_id, old.destination, old.line_id, old.line_name) then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = new.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma')
     and (coalesce(trim(new.edit_reason), '') = '' or new.edit_reason is not distinct from old.edit_reason) then
    raise exception 'This booking has an invoice. Changing a key field needs a reason.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_key_after_invoice on public.ff_shipments;
create trigger aa_guard_ff_key_after_invoice before update on public.ff_shipments for each row execute function public.guard_ff_key_after_invoice();

create or replace function public.request_booking_change(p_id uuid, p_changes jsonb, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; k text; v_old jsonb := '{}'::jsonb; v_row jsonb;
  allowed text[] := array['booking_type','incoterm','customer_name','booking_party_id','port_of_loading','port_of_loading_id','destination','destination_port_id','line_name','line_id'];
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (allowed)) then raise exception '% cannot be changed this way.', k using errcode = 'restrict_violation'; end if;
  end loop;
  v_row := to_jsonb(s);
  for k in select jsonb_object_keys(p_changes) loop v_old := v_old || jsonb_build_object(k, v_row -> k); end loop;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_change', p_id::text, s.ref, 'Change on ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending',
          jsonb_build_object('old', v_old, 'new', p_changes, 'reason', trim(p_reason)));
end $$;

create or replace function public.approve_booking_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; ch jsonb; r public.ff_shipments%rowtype; v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a booking change.' using errcode = 'insufficient_privilege'; end if;
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_change' and status = 'Pending' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  ch := a.payload -> 'new';
  r := jsonb_populate_record(null::public.ff_shipments, ch);
  perform set_config('app.key_change', '1', true);
  update public.ff_shipments s set
    booking_type = case when ch ? 'booking_type' then r.booking_type else s.booking_type end,
    incoterm = case when ch ? 'incoterm' then r.incoterm else s.incoterm end,
    customer_name = case when ch ? 'customer_name' then r.customer_name else s.customer_name end,
    booking_party_id = case when ch ? 'booking_party_id' then r.booking_party_id else s.booking_party_id end,
    port_of_loading = case when ch ? 'port_of_loading' then r.port_of_loading else s.port_of_loading end,
    port_of_loading_id = case when ch ? 'port_of_loading_id' then r.port_of_loading_id else s.port_of_loading_id end,
    destination = case when ch ? 'destination' then r.destination else s.destination end,
    destination_port_id = case when ch ? 'destination_port_id' then r.destination_port_id else s.destination_port_id end,
    line_name = case when ch ? 'line_name' then r.line_name else s.line_name end,
    line_id = case when ch ? 'line_id' then r.line_id else s.line_id end,
    edit_reason = a.payload ->> 'reason'
   where s.id = a.entity_id::uuid;
  perform set_config('app.key_change', '', true);
  select name into v_me from public.profiles where id = auth.uid();
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;
revoke all on function public.request_booking_change(uuid, jsonb, text), public.approve_booking_change(uuid) from public, anon;
grant execute on function public.request_booking_change(uuid, jsonb, text), public.approve_booking_change(uuid) to authenticated;
