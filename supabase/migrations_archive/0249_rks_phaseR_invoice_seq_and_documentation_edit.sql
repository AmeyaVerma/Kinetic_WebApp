-- 0249 (RKS, Phase R: R1 + R2 + R3). APPLIED 7 Dec 2026 on Ameya's yes (as rks_phaseR_invoice_seq_and_documentation_edit).
--
-- R1. Tax invoice numbers (ERP-0001, ...) must never reset at the financial-year change.
--   save_invoice calls next_document_number('erp_invoice') with no FY, so it fell back to fy_code() and the counter row
--   (tenant, 'erp_invoice', '2627') would have restarted at 1 on 1 Apr 2027 = duplicate numbers.
--   Fix at the single choke point: the series 'erp_invoice' always uses the fixed key 'ALL'. The current value is carried over
--   (largest value of any existing FY row per tenant). PF / CN / DN keep their FY-based keys: their numbers include the FY.
--   Kinetic's own series ('KLF', allocate_invoice_number) is untouched (phase K2).
create or replace function public.next_document_number(p_series text, p_fy_code text default null)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_fy text := case when p_series = 'erp_invoice' then 'ALL' else coalesce(p_fy_code, public.fy_code()) end;
  v_next int;
begin
  if public.auth_tenant_id() is null then
    raise exception 'no tenant in session';
  end if;

  insert into public.document_sequences (tenant_id, series, fy_code, last_value)
  values (public.auth_tenant_id(), p_series, v_fy, 1)
  on conflict (tenant_id, series, fy_code)
    do update set last_value = public.document_sequences.last_value + 1
  returning last_value into v_next;

  return v_next;
end;
$function$;

insert into public.document_sequences (tenant_id, series, fy_code, last_value)
select tenant_id, 'erp_invoice', 'ALL', max(last_value)
from public.document_sequences
where series = 'erp_invoice' and fy_code <> 'ALL'
group by tenant_id
on conflict (tenant_id, series, fy_code) do update
  set last_value = greatest(public.document_sequences.last_value, excluded.last_value);

-- The old per-FY rows are now dead (nothing reads them); keep them as history rather than delete.

-- R3. Documentation edits the non-key booking fields directly, exactly like Ops.
--   Before: Documentation also had customer_id as free and lacked 'mode'. Now Documentation = Ops: shipment details + mode.
--   Key fields (customer, booking party, port of loading, destination, incoterm, Import/Export, shipping line) still need an
--   Admin's approval. The per-module Edit tick (a0_guard_tab_edit), the mode lock after a Tax Invoice / released BL
--   (aa_guard_ff_mode_change) and the closed-booking lock (a1_guard_closed_booking) still apply on top.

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
  if public.auth_role() in ('ops', 'documentation') then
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

-- R2. On an RKS EXPORT, RKS must be the origin agent on the BL: the mirror of the import rule (delivery agent must be RKS).
--   The BL check reads the origin / forwarding agent text ('origin_agent') and requires "RKS Global Logistics". Same flag, same
--   confirm-with-a-note flow, same bell + queued email. A "?" (cannot read) flags for a person, it blocks nothing.
--   bl_checks.delivery_agent_ok keeps its name and now means "the RKS-agent rule passed" for either booking type.
--   Imports behave exactly as before.
create or replace function public.record_bl_label(p_line text, p_field text, p_label text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id(); k text := upper(trim(coalesce(p_line, ''))); cur jsonb; arr jsonb;
begin
  if v_ten is null or not public.has_tab('documents') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if k = '' or coalesce(trim(p_field), '') = '' or coalesce(trim(p_label), '') = '' then return; end if;
  if p_field not in ('bl_no', 'shipper', 'consignee', 'notify_party', 'vessel', 'voyage', 'pol', 'pod', 'packages', 'gross_weight_kg', 'delivery_agent', 'origin_agent') then
    raise exception 'Unknown BL field.' using errcode = 'restrict_violation';
  end if;
  select labels into cur from public.bl_profiles where tenant_id = v_ten and line_key = k;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into arr from (
    select trim(p_label) x union all
    select v from jsonb_array_elements_text(coalesce(cur -> p_field, '[]'::jsonb)) v where lower(v) <> lower(trim(p_label)) limit 8) q;
  insert into public.bl_profiles (tenant_id, line_key, labels, updated_at) values (v_ten, k, jsonb_build_object(p_field, arr), now())
  on conflict (tenant_id, line_key) do update set labels = public.bl_profiles.labels || jsonb_build_object(p_field, arr), updated_at = now();
end $function$;

create or replace function public.save_bl_check(p_file uuid, p_read jsonb, p_method text default 'text'::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  f public.ff_doc_files%rowtype; s public.ff_shipments%rowtype; v_me text; v_id uuid;
  res jsonb := '[]'::jsonb; v_diff int := 0; v_unread int := 0; v_agent boolean; v_status text;
  r jsonb; bl_c text[]; bk_c text[]; v_missing text[]; v_extra text[]; v_seal_bad text[]; c record; v_bl_seal text;
  v_w numeric; v_bw numeric; v_label text; u record; v_title text; v_body text; v_line text; v_rule boolean; v_agent_txt text;
begin
  select * into f from public.ff_doc_files where id = p_file and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or f.slot not in ('HBL', 'MBL') then raise exception 'That HBL or MBL file does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_rks_tenant(f.tenant_id) or not public.has_tab('documents') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_method, 'text') not in ('text', 'ocr', 'ai', 'manual') then raise exception 'Unknown reading method.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = f.ff_shipment_id;
  select name into v_me from public.profiles where id = auth.uid();
  v_rule := s.booking_type in ('Import', 'Export');

  r := jsonb_build_object('field', 'bl_no', 'label', f.slot || ' number', 'bl', p_read ->> 'bl_no', 'booking', case f.slot when 'HBL' then s.hbl_no else s.mbl_no end);
  res := res || (r || jsonb_build_object('status', case when public._bl_tight(r ->> 'bl') is null then 'unreadable' when public._bl_tight(r ->> 'booking') is null then 'not on booking'
    when public._bl_tight(r ->> 'bl') = public._bl_tight(r ->> 'booking') then 'match' else 'differs' end));

  foreach v_label in array array['shipper', 'consignee', 'notify_party', 'vessel', 'pol', 'pod'] loop
    r := jsonb_build_object('field', v_label,
      'label', case v_label when 'notify_party' then 'Notify party' when 'pol' then 'Port of loading' when 'pod' then 'Port of discharge' else initcap(v_label) end,
      'bl', p_read ->> v_label,
      'booking', case v_label when 'shipper' then s.shipper when 'consignee' then s.consignee when 'notify_party' then s.notify_party when 'vessel' then s.vessel_name
                              when 'pol' then coalesce(nullif(s.port_of_loading, ''), s.origin) else s.destination end);
    res := res || (r || jsonb_build_object('status', case when public._bl_norm(r ->> 'bl') is null then 'unreadable' when public._bl_norm(r ->> 'booking') is null then 'not on booking'
      when public._bl_near(r ->> 'bl', r ->> 'booking') then 'match' else 'differs' end));
  end loop;

  r := jsonb_build_object('field', 'voyage', 'label', 'Voyage', 'bl', p_read ->> 'voyage', 'booking', s.voyage_no);
  res := res || (r || jsonb_build_object('status', case when public._bl_tight(r ->> 'bl') is null then 'unreadable' when public._bl_tight(r ->> 'booking') is null then 'not on booking'
    when public._bl_tight(r ->> 'bl') = public._bl_tight(r ->> 'booking') then 'match' else 'differs' end));
  r := jsonb_build_object('field', 'packages', 'label', 'Packages', 'bl', p_read ->> 'packages', 'booking', s.packages::text);
  res := res || (r || jsonb_build_object('status', case when nullif(regexp_replace(coalesce(r ->> 'bl', ''), '\D', '', 'g'), '') is null then 'unreadable'
    when nullif(regexp_replace(coalesce(r ->> 'booking', ''), '\D', '', 'g'), '') is null then 'not on booking'
    when regexp_replace(r ->> 'bl', '\D', '', 'g')::numeric = regexp_replace(r ->> 'booking', '\D', '', 'g')::numeric then 'match' else 'differs' end));

  select sum(gross_weight_kg) into v_bw from public.ff_containers where ff_shipment_id = s.id;
  v_bw := coalesce(nullif(v_bw, 0), nullif(regexp_replace(coalesce(s.gross_weight_kg::text, ''), '[^0-9.]', '', 'g'), '')::numeric);
  v_w := nullif(regexp_replace(coalesce(p_read ->> 'gross_weight_kg', ''), '[^0-9.]', '', 'g'), '')::numeric;
  res := res || jsonb_build_object('field', 'gross_weight', 'label', 'Gross weight (kg)', 'bl', v_w, 'booking', v_bw,
    'status', case when v_w is null then 'unreadable' when v_bw is null then 'not on booking' when abs(v_w - v_bw) <= greatest(1, v_bw * 0.005) then 'match' else 'differs' end);

  select array_agg(distinct public._bl_tight(x ->> 'no')) filter (where public._bl_tight(x ->> 'no') is not null) into bl_c from jsonb_array_elements(coalesce(p_read -> 'containers', '[]'::jsonb)) x;
  select array_agg(distinct public._bl_tight(container_no)) filter (where public._bl_tight(container_no) is not null) into bk_c from public.ff_containers where ff_shipment_id = s.id;
  select array_agg(x) into v_missing from unnest(coalesce(bk_c, '{}')) x where not (x = any (coalesce(bl_c, '{}')));
  select array_agg(x) into v_extra from unnest(coalesce(bl_c, '{}')) x where not (x = any (coalesce(bk_c, '{}')));
  res := res || jsonb_build_object('field', 'containers', 'label', 'Container numbers', 'bl', array_to_string(bl_c, ', '), 'booking', array_to_string(bk_c, ', '),
    'status', case when bl_c is null then 'unreadable' when bk_c is null then 'not on booking' when v_missing is null and v_extra is null then 'match' else 'differs' end,
    'detail', concat_ws('; ', case when v_missing is not null then 'not on the BL: ' || array_to_string(v_missing, ', ') end, case when v_extra is not null then 'not on the booking: ' || array_to_string(v_extra, ', ') end));
  for c in select public._bl_tight(container_no) no, public._bl_tight(coalesce(nullif(custom_seal_no, ''), seal_no)) seal, public._bl_tight(seal_no) line_seal from public.ff_containers where ff_shipment_id = s.id loop
    select public._bl_tight(x ->> 'seal') into v_bl_seal from jsonb_array_elements(coalesce(p_read -> 'containers', '[]'::jsonb)) x where public._bl_tight(x ->> 'no') = c.no limit 1;
    if v_bl_seal is not null and coalesce(c.seal, c.line_seal) is not null and v_bl_seal is distinct from c.seal and v_bl_seal is distinct from c.line_seal then
      v_seal_bad := v_seal_bad || (c.no || ' (BL ' || v_bl_seal || ', booking ' || coalesce(c.seal, c.line_seal) || ')');
    end if;
  end loop;
  res := res || jsonb_build_object('field', 'seals', 'label', 'Seal numbers', 'bl', null, 'booking', null,
    'status', case when bl_c is null then 'unreadable' when v_seal_bad is null then 'match' else 'differs' end, 'detail', array_to_string(v_seal_bad, '; '));

  if v_rule then
    -- Import: the delivery agent must be RKS. Export: the origin (forwarding) agent must be RKS.
    v_agent_txt := case when s.booking_type = 'Import' then p_read ->> 'delivery_agent' else p_read ->> 'origin_agent' end;
    v_agent := case when public._bl_norm(v_agent_txt) is null then null
                    else public._bl_tight(v_agent_txt) like '%RKSGLOBAL%' end;
    res := res || jsonb_build_object('field', case when s.booking_type = 'Import' then 'delivery_agent' else 'origin_agent' end,
      'label', case when s.booking_type = 'Import' then 'Delivery agent (must be RKS Global Logistics)' else 'Origin agent (must be RKS Global Logistics)' end,
      'bl', v_agent_txt, 'booking', 'RKS Global Logistics',
      'status', case when v_agent is null then 'unreadable' when v_agent then 'match' else 'differs' end);
  end if;

  select count(*) filter (where x ->> 'status' = 'differs'), count(*) filter (where x ->> 'status' = 'unreadable') into v_diff, v_unread from jsonb_array_elements(res) x;
  v_status := case when v_diff > 0 or (v_rule and v_agent is not true) then 'mismatch' when v_unread > 0 then 'unreadable' else 'ok' end;

  insert into public.bl_checks (tenant_id, ff_shipment_id, doc_file_id, slot, method, read, results, mismatches, unreadable, delivery_agent_ok, status, created_by_name)
  values (f.tenant_id, s.id, f.id, f.slot, coalesce(p_method, 'text'), coalesce(p_read, '{}'::jsonb), res, v_diff, v_unread, case when v_rule then coalesce(v_agent, false) end, v_status, v_me)
  returning id into v_id;

  if v_status = 'mismatch' then
    select string_agg(x ->> 'label', ', ') into v_body from jsonb_array_elements(res) x where x ->> 'status' = 'differs' or (x ->> 'field' in ('delivery_agent', 'origin_agent') and x ->> 'status' <> 'match');
    v_title := f.slot || ' check: ' || coalesce(s.ref, '') || case when s.booking_type = 'Import' and v_agent is not true then ' · delivery agent is not RKS'
                                                                    when s.booking_type = 'Export' and v_agent is not true then ' · origin agent is not RKS'
                                                                    else ' differs from the booking' end;
    v_body := 'Check these on the ' || f.slot || ': ' || coalesce(v_body, '—') || '.';
    for u in select distinct m.user_id, p.email from public.memberships m join public.profiles p on p.id = m.user_id
              where m.tenant_id = f.tenant_id and (m.role in ('admin', 'documentation') or m.user_id = s.sales_owner_id) and coalesce(p.status, 'Active') = 'Active' loop
      insert into public.notifications (tenant_id, user_id, type, title, body, link) values (f.tenant_id, u.user_id, 'bl_check', v_title, v_body, '/freight/' || s.id || '?tab=documents');
      if u.email is not null then
        insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status)
        values (f.tenant_id, 'bl_check', 'email', u.email, u.user_id, v_title, v_body || ' Open: /freight/' || s.id, 'bl_check', v_id::text, 'Queued');
      end if;
    end loop;
  end if;

  return jsonb_build_object('id', v_id, 'status', v_status, 'mismatches', v_diff, 'unreadable', v_unread, 'delivery_agent_ok', v_agent, 'results', res);
end $function$;
