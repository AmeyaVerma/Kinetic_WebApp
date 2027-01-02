-- 0212: RKS Admin edits every booking field (brief RKS_ADMIN_EDIT_BOOKING, 6 Dec 2026).
--
-- Already enforced before this file (0159, 0162, 0189): only Admin and Documentation can change the booking's own details, and the generic
-- audit trigger records old and new values. This file closes the three gaps:
--   1. Booking fields that were NOT in that list (special handling, days of credit, the air fields, agent booking no.) are now protected too.
--   2. A financially closed booking can be changed only with a reason, and the reason is written to the audit log.
--   3. The created date never changes. (The job number is already locked by assign_ff_ref. ff_shipments has no creator column: the creator is
--      the INSERT row in the audit log, which nobody can edit.)

-- 1. the extra booking fields, for RKS bookings only (Kinetic's freight screens are not touched)
create or replace function public.guard_ff_booking_edit2() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.auth_role() in ('admin', 'documentation') then return new; end if;
  if not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then return new; end if;
  if (new.special_handling, new.days_of_credit, new.awb_no, new.airline, new.flight_no, new.chargeable_weight_kg, new.agent_booking_no)
     is distinct from (old.special_handling, old.days_of_credit, old.awb_no, old.airline, old.flight_no, old.chargeable_weight_kg, old.agent_booking_no) then
    raise exception 'Only Documentation and Admin can edit a booking.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_booking_edit2 on public.ff_shipments;
create trigger aa_guard_ff_booking_edit2 before update on public.ff_shipments for each row execute function public.guard_ff_booking_edit2();

-- 2 and 3. closed booking needs a reason; created date is fixed
create or replace function public.guard_ff_closed_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o jsonb; n jsonb; v_fields text;
begin
  if auth.uid() is null then return new; end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'The created date of a booking never changes.' using errcode = 'restrict_violation';
  end if;
  if coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1' then return new; end if;
  if not coalesce(old.lc_closed, false) then return new; end if;
  if not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then return new; end if;
  o := jsonb_build_object('customer_name',old.customer_name,'booking_party_id',old.booking_party_id,'shipper',old.shipper,'consignee',old.consignee,'notify_party',old.notify_party,
    'origin',old.origin,'port_of_loading',old.port_of_loading,'destination',old.destination,'incoterm',old.incoterm,'booking_type',old.booking_type,'commodity',old.commodity,
    'hs_code',old.hs_code,'packages',old.packages,'package_type',old.package_type,'gross_weight_kg',old.gross_weight_kg,'net_weight_kg',old.net_weight_kg,'volume_m3',old.volume_m3,
    'vessel_name',old.vessel_name,'voyage_no',old.voyage_no,'pol_eta',old.pol_eta,'pol_etd',old.pol_etd,'pod_eta',old.pod_eta,'line_name',old.line_name,'line_booking_no',old.line_booking_no,
    'agent_name',old.agent_name,'agent_booking_no',old.agent_booking_no,'hbl_freight_terms',old.hbl_freight_terms,'mbl_freight_terms',old.mbl_freight_terms,'mode',old.mode,
    'mbl_no',old.mbl_no,'hbl_no',old.hbl_no,'surveyor_name',old.surveyor_name,'empty_container_yard_origin',old.empty_container_yard_origin,'igm_no',old.igm_no,'igm_date',old.igm_date,
    'igm_item_no',old.igm_item_no,'free_days',old.free_days,'special_handling',old.special_handling,'days_of_credit',old.days_of_credit,'awb_no',old.awb_no,'airline',old.airline,
    'flight_no',old.flight_no,'chargeable_weight_kg',old.chargeable_weight_kg,'container_type',old.container_type,'size_of_container',old.size_of_container,'seal_no',old.seal_no,
    'custom_seal_no',old.custom_seal_no,'cro_valid_till',old.cro_valid_till);
  n := jsonb_build_object('customer_name',new.customer_name,'booking_party_id',new.booking_party_id,'shipper',new.shipper,'consignee',new.consignee,'notify_party',new.notify_party,
    'origin',new.origin,'port_of_loading',new.port_of_loading,'destination',new.destination,'incoterm',new.incoterm,'booking_type',new.booking_type,'commodity',new.commodity,
    'hs_code',new.hs_code,'packages',new.packages,'package_type',new.package_type,'gross_weight_kg',new.gross_weight_kg,'net_weight_kg',new.net_weight_kg,'volume_m3',new.volume_m3,
    'vessel_name',new.vessel_name,'voyage_no',new.voyage_no,'pol_eta',new.pol_eta,'pol_etd',new.pol_etd,'pod_eta',new.pod_eta,'line_name',new.line_name,'line_booking_no',new.line_booking_no,
    'agent_name',new.agent_name,'agent_booking_no',new.agent_booking_no,'hbl_freight_terms',new.hbl_freight_terms,'mbl_freight_terms',new.mbl_freight_terms,'mode',new.mode,
    'mbl_no',new.mbl_no,'hbl_no',new.hbl_no,'surveyor_name',new.surveyor_name,'empty_container_yard_origin',new.empty_container_yard_origin,'igm_no',new.igm_no,'igm_date',new.igm_date,
    'igm_item_no',new.igm_item_no,'free_days',new.free_days,'special_handling',new.special_handling,'days_of_credit',new.days_of_credit,'awb_no',new.awb_no,'airline',new.airline,
    'flight_no',new.flight_no,'chargeable_weight_kg',new.chargeable_weight_kg,'container_type',new.container_type,'size_of_container',new.size_of_container,'seal_no',new.seal_no,
    'custom_seal_no',new.custom_seal_no,'cro_valid_till',new.cro_valid_till);
  if o = n then return new; end if;
  if coalesce(trim(new.edit_reason), '') = '' then
    raise exception 'This booking is financially closed. Changing it needs a reason.' using errcode = 'restrict_violation';
  end if;
  select string_agg(k, ', ' order by k) into v_fields from jsonb_object_keys(n) k where o -> k is distinct from n -> k;
  perform public.audit_event('BOOKING_EDITED_AFTER_CLOSE', 'ff_shipments', new.id, jsonb_build_object('reason', trim(new.edit_reason), 'fields', v_fields));
  -- edit_reason is left in place for the print-field guard (aa_guard_ff_print_edit), which clears it
  return new;
end $$;
drop trigger if exists aa_guard_ff_closed_edit on public.ff_shipments;
create trigger aa_guard_ff_closed_edit before update on public.ff_shipments for each row execute function public.guard_ff_closed_edit();

-- 4. the audit table only accepts known event names: add the new one (applied as 0212b)
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action = any (array[
  'INSERT','UPDATE','DELETE','BL_SIGNED','SIGNING_PIN_SET','SIGNING_PIN_FAILED','SIGNING_LOCKED_OUT','DOCUMENT_DOWNLOADED','VIEW_AS','ZOHO_CONNECTED','ZOHO_DISCONNECTED',
  'BIN_RESTORED','BIN_PURGED','PERIOD_CLOSED','PERIOD_REOPENED','MONTHLY_EXPORT','BOOKING_UNLOCKED','BOOKING_RELOCKED','BOOKING_EDITED_AFTER_CLOSE']));
