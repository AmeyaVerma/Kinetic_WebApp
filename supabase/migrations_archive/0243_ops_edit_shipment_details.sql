-- 0243 (RKS, BUG-3). Ameya, 7 Dec: "let them edit". Ops may change the Shipment details fields directly, with no approval:
-- commodity, HS code, packages, package type, gross/net weight, volume, mode, line booking no., agent,
-- freight terms, MBL/HBL no., carrier booking ref, IGM no./date/item, free days, BL date (the same list Documentation
-- already had, plus mode). NOT APPLIED until Ameya says yes.
-- Unchanged: the page's "key fields" still go to an Admin as a Booking change request (customer / booking party,
-- port of loading, destination, incoterm, Import/Export, shipping line); that request flow already works.
-- Unchanged and still enforced by their own triggers: mode locked once a Tax Invoice is issued or the BL is released
-- (aa_guard_ff_mode_change), a closed booking is read-only (a1_guard_closed_booking), the per-module Edit tick
-- (a0_guard_tab_edit). Every change is still written to History by the audit trigger.
create or replace function public.guard_ff_booking_edit()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o jsonb; n jsonb; free_keys text[] := array['shipper','shipper_party_id','consignee','consignee_party_id','notify_party','notify_party_id','origin','origin_port_id',
  'vessel_name','voyage_no','pol_eta','pol_etd','pod_eta','line_booking_no'];
  shipment_keys text[] := array['commodity','hs_code','packages','package_type','gross_weight_kg','volume_m3','line_booking_no','agent_ref','agent_name','agent_contact',
      'hbl_freight_terms','mbl_freight_terms','mbl_no','carrier_booking_ref','surveyor_name','empty_container_yard_origin','hbl_no','igm_no','igm_date','igm_item_no','free_days','net_weight_kg','bl_date'];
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
    free_keys := free_keys || shipment_keys || array['customer_id'];
  elsif public.auth_role() = 'ops' then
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
