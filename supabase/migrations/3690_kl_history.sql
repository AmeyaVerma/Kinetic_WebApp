-- A second run stops here and changes nothing; 3690_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3690 and signature = '(done)') then raise exception '3690 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3690 (C7): the history of an NVOCC booking for the people with the History tick (kb.audit.view): holds, dates, terms, voyage, containers put on and taken off, container dates, Customs holds,
-- BL steps, releases and passes, DO, papers, lifecycle, closing. An allowed list of fields (_kl_change_lines): a field that is not in it is never named, so no rate, amount, slot or cost can
-- pass. The charges and the slot cost are added for Admins only. Containers put on and taken off are read from the lines themselves; the history triggers on them are the pay package's (3669).
create index if not exists audit_log_nv_booking_idx on public.audit_log ((coalesce(new_data, old_data) ->> 'booking_id')) where table_name in ('bls', 'cro_documents', 'kl_delivery_orders', 'kl_customs_holds', 'release_overrides', 'kl_do_checks', 'kl_agent_collections', 'kl_rollovers', 'kl_bl_surrenders', 'booking_documents', 'booking_milestones', 'container_activity_marks', 'invoices', 'booking_charges', 'kl_booking_slot_costs', 'booking_containers', 'bl_versions', 'bl_amendments', 'container_events');

create or replace function public._kl_named(p_key text, p_id text) returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare u uuid := public.try_uuid(p_id); r text;
begin
  if u is null then return nullif(btrim(p_id), ''); end if;
  r := case when p_key = 'booking_party_id' then (select display_name from public.parties where id = u) when p_key like '%agent_id' then (select name from public.agents where id = u) when p_key = 'vessel_id' then (select name from public.vessels where id = u)
    when p_key in ('surveyor_id', 'surveyor_ref_id') then (select name from public.surveyors where id = u) when p_key in ('empty_yard_id', 'depot_id', 'return_depot_id', 'empty_depot_id') then (select name from public.empty_depots where id = u)
    when p_key = 'cha_id' then (select name from public.chas where id = u) when p_key in ('held_by', 'sales_owner_id') then (select name from public.profiles where id = u) end;
  return coalesce(r, 'a record no longer in the lists');
end $function$;
create or replace function public._kl_legs_words(p jsonb) returns text language sql stable set search_path to 'public' as $function$
  select nullif(string_agg(btrim(concat_ws(' ', nullif(x ->> 'vesselName', ''), nullif(x ->> 'voyageNo', ''))) || ' (' || coalesce(to_char(left(nullif(x ->> 'etdOrigin', ''), 10)::date, 'DD/MM/YYYY'), 'no ETD') || ' to ' || coalesce(to_char(left(nullif(x ->> 'etaDestination', ''), 10)::date, 'DD/MM/YYYY'), 'no ETA') || ')', ', ' order by o), '')
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]' end) with ordinality t(x, o) $function$;

create or replace function public._kl_change_lines(p_table text, p_action text, o jsonb, n jsonb) returns table(kind text, what text, before text, after text) language plpgsql stable security definer set search_path to 'public' as $function$
declare
  d jsonb := coalesce(n, o); k text; l text; b text; a text; subj text := ''; labels jsonb;
  bk constant jsonb := '{"booking_party_id":"Customer","booking_date":"Booking date","direction":"Import or export","principal":"Principal","shipper":"Shipper","consignee":"Consignee","notify_party":"Notify party","origin_agent_id":"Agent at the loading port","destination_agent_id":"Agent at the discharge port","canvassed_by_agent_id":"Agent who brought it",
    "transshipment_agent":"Transhipment agent","free_days_origin":"Free days (origin)","free_days_dest":"Free days (destination)","free_days":"Free days","line_free_days":"The line''s free days","voyage_no":"Voyage","vessel_id":"Vessel","pol":"POL","pod":"POD","port_of_receipt":"Place of receipt","final_place_of_discharge":"Final port","etd":"ETD","eta":"ETA","freight_terms":"Freight terms","freight_payable_at":"Freight payable at",
    "surveyor_ref_id":"Surveyor","empty_yard_id":"Empty yard","depot_id":"Empty pickup depot","return_depot_id":"Empty return depot","cha_id":"CHA","terminal":"Terminal","mbl_no":"MBL no.","hbl_no":"House BL no.","mbl_date":"MBL date","hbl_date":"House BL date","shipped_on_board":"Shipped on board","planned_gate_open":"Gate open","planned_gate_close":"Gate close","planned_si_cutoff":"SI cut-off","planned_vgm_cutoff":"VGM cut-off","planned_cy_cutoff":"CY cut-off",
    "container_type":"Container type","container_qty":"Containers","container_nos":"Container numbers","size_of_container":"Container size","seal_no":"Seal no.","custom_seal_no":"Customs seal no.","commodity":"Commodity","cargo_description":"Cargo","hs_code":"HS code","packages":"Packages","package_type":"Package type","gross_weight_kg":"Gross weight (kg)","net_weight_kg":"Net weight (kg)","measurement_m3":"Volume (CBM)","hazmat_status":"Hazardous","msds_path":"MSDS",
    "customer_reference":"Customer reference","shipping_line":"Shipping line","shipment_type":"Shipment type","shipment_terms":"Terms of sale","cargo_class":"Cargo class","igm_no":"IGM no.","igm_date":"IGM date","item_number":"Item no.","arrival_date":"Arrived on","sb_number":"Shipping bill no.","sb_date":"Shipping bill date","leo_date":"LEO date","do_number":"DO no.","do_valid_upto":"DO valid till","cfs":"CFS","transhipment":"Transhipment","cross_trade":"Cross trade","reefer_set_temp_c":"Reefer temperature","sales_owner_id":"Sales person","is_test":"Test booking"}';
  days constant text[] := array['etd', 'eta', 'booking_date']; times constant text[] := array['planned_gate_open', 'planned_gate_close', 'planned_si_cutoff', 'planned_vgm_cutoff', 'planned_cy_cutoff'];
begin
  if p_table = 'bookings' then
    kind := 'Booking'; before := null; after := null;
    if p_action = 'INSERT' then what := 'Created the booking'; return next; return; elsif p_action = 'DELETE' then what := 'Deleted the booking'; return next; return;
    elsif p_action <> 'UPDATE' then what := upper(left(replace(p_action, '_', ' '), 1)) || lower(substr(replace(p_action, '_', ' '), 2)); after := nullif(btrim(coalesce(n ->> 'reason', n ->> 'note', '')), ''); return next; return; end if;
    if nullif(o ->> 'held_at', '') is null and nullif(n ->> 'held_at', '') is not null or (coalesce(o ->> 'workflow_status', '') <> 'Hold' and n ->> 'workflow_status' = 'Hold') then what := 'Put on hold'; before := null; after := nullif(n ->> 'hold_reason', ''); return next;
    elsif o ->> 'workflow_status' = 'Hold' and coalesce(n ->> 'workflow_status', '') <> 'Hold' then what := 'Taken off hold'; before := nullif(o ->> 'hold_reason', ''); after := null; return next;
    elsif n ->> 'workflow_status' = 'Hold' and o ->> 'hold_reason' is distinct from n ->> 'hold_reason' then what := 'Reason for the hold'; before := o ->> 'hold_reason'; after := n ->> 'hold_reason'; return next; end if;
    if coalesce(o ->> 'cancelled', 'false') <> coalesce(n ->> 'cancelled', 'false') then what := case when n ->> 'cancelled' = 'true' then 'Cancelled the booking' else 'Cancellation taken back' end; before := null; after := nullif(n ->> 'cancel_reason', ''); return next; end if;
    if coalesce(o ->> 'voided', 'false') <> coalesce(n ->> 'voided', 'false') then what := 'Voided the booking'; before := null; after := nullif(n ->> 'void_reason', ''); return next; end if;
    if o ->> 'workflow_status' is distinct from n ->> 'workflow_status' and coalesce(o ->> 'workflow_status', '') <> 'Hold' and coalesce(n ->> 'workflow_status', '') <> 'Hold' then what := 'Status'; before := nullif(o ->> 'workflow_status', ''); after := nullif(n ->> 'workflow_status', ''); return next; end if;
    if o -> 'vessel_legs' is distinct from n -> 'vessel_legs' then b := public._kl_legs_words(o -> 'vessel_legs'); a := public._kl_legs_words(n -> 'vessel_legs'); if b is distinct from a then what := 'Vessels'; before := b; after := a; return next; end if; end if;
    if o -> 'container_details' is distinct from n -> 'container_details' then what := 'Container and cargo rows changed'; before := null; after := null; return next; end if;
    for k, l in select x.key, x.value from jsonb_each_text(bk) x where (o -> x.key) is distinct from (n -> x.key) loop
      b := nullif(btrim(coalesce(o ->> k, '')), ''); a := nullif(btrim(coalesce(n ->> k, '')), '');
      if k = 'msds_path' then b := null; a := case when a is null then 'Removed' else 'Uploaded' end;
      elsif k like '%_id' then b := public._kl_named(k, b); a := public._kl_named(k, a);
      elsif k = any (days) then b := public.kl_local_date(b::timestamptz)::text; a := public.kl_local_date(a::timestamptz)::text;
      elsif k = any (times) then b := to_char(b::timestamptz at time zone 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI'); a := to_char(a::timestamptz at time zone 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI'); end if;
      if b is distinct from a then what := l; before := left(b, 300); after := left(a, 300); return next; end if;
    end loop;
    return;
  end if;
  if p_table = 'bls' then kind := 'BL'; subj := coalesce(d ->> 'role', '') || ' BL' || coalesce(' ' || nullif(d ->> 'bl_number', ''), ''); labels := '{"status":"status","lifecycle":"stage","bl_type":"type","bl_number":"number","mbl_number":"MBL no.","carrier_booking_no":"line''s booking no.","carrier_name":"line","manifest_status":"manifest","cancel_reason":"cancelled because"}';
  elsif p_table = 'cro_documents' then kind := 'CRO'; subj := 'Pickup order' || coalesce(' ' || nullif(d ->> 'cro_no', ''), ''); labels := '{"status":"status","valid_until":"valid till","qty":"containers","size_group":"size","released_to":"released to","container_no":"container","void_reason":"voided because"}';
  elsif p_table = 'kl_delivery_orders' then kind := 'DO'; subj := 'DO' || coalesce(' ' || nullif(d ->> 'do_no', ''), ''); labels := '{"valid_till":"valid till","deliver_to":"deliver to","to_terminal":"terminal or CFS","void_reason":"voided because"}';
  elsif p_table = 'kl_customs_holds' then kind := 'Customs hold'; subj := 'Customs hold'; labels := '{"status":"status","held_from":"from","held_to":"till","days_off":"days taken off","decision_note":"note"}';
  elsif p_table = 'release_overrides' then kind := 'Release'; subj := 'Released before payment' || coalesce(': ' || nullif(d ->> 'what', ''), ''); labels := '{}';
  elsif p_table = 'kl_do_checks' then kind := 'DO'; labels := '{"hbl_surrendered_at":"Original House BL back","line_do_received_at":"Line''s DO received","line_do_none_at":"Line''s DO not needed","ooc_at":"Customs out of charge"}';
  elsif p_table = 'kl_agent_collections' then kind := 'Agent'; subj := 'Agent has collected' || coalesce(', ' || nullif(d ->> 'agent_name', ''), ''); labels := '{"confirmed_on":"confirmed on","undo_reason":"taken back because"}';
  elsif p_table = 'kl_rollovers' then kind := 'Sailing'; subj := 'Rolled over'; labels := '{}';
  elsif p_table = 'kl_bl_surrenders' then kind := 'BL'; labels := '{"obl_returned_at":"Original BL set returned","sent_at":"Surrender sent","confirmed_at":"Surrender confirmed"}';
  elsif p_table = 'bl_amendments' then kind := 'BL'; subj := 'BL amendment'; labels := '{"status":"status","reject_reason":"refused because"}';
  elsif p_table = 'booking_documents' then kind := 'Document'; subj := replace(coalesce(d ->> 'doc_type', 'File'), '_', ' '); labels := '{"status":"status"}';
  elsif p_table = 'booking_milestones' then kind := 'Lifecycle'; subj := coalesce('{"lc_booking_received": "Booking received", "lc_rates_set": "Rates set", "lc_carrier_confirmed": "Booking confirmed with the carrier", "lc_vessel_fixed": "Vessel and ETD fixed", "lc_si": "SI received", "lc_vgm": "VGM received", "lc_sb_leo": "Shipping bill and LEO (CHA)", "lc_hbl_draft_sent": "HBL draft sent", "lc_hbl_draft_approved": "HBL draft approved", "lc_mbl_received": "MBL received from the carrier", "lc_hbl_released": "HBL released (after payment or Admin release)", "lc_onboard_sent": "Onboard confirmation sent", "lc_prealert": "Pre-alert to the destination agent", "lc_hbl_surrendered": "HBL surrendered, telexed or seaway released", "lc_mbl_surrendered": "MBL surrendered, telexed or seaway released with the line", "lc_freight_invoice": "Freight invoice", "lc_local_invoice": "Local invoice", "lc_zoho_draft": "Draft to Zoho Books", "lc_payment_received": "Payment received", "lc_agent_soa": "Agent SOA for the month", "lc_close": "Close booking", "lc_origin_confirmation": "Booking confirmation from the origin agent", "lc_eta_updated": "ETA updated", "lc_cfs_nomination": "CFS nomination (job order)", "lc_hbl_draft_origin": "HBL draft from the origin agent", "lc_hbl_issued": "HBL approved and issued by Mumbai", "lc_igm_filed": "IGM filed by the surveyor", "lc_can_sent": "Arrival notice (CAN) sent", "lc_obl_received": "OBL received from the consignee", "lc_mbl_line_released": "Line MBL released", "lc_do_released": "DO released (after payment or Admin release)", "lc_offloading_letter": "Off-loading letter"}'::jsonb ->> (d ->> 'key'), initcap(replace(regexp_replace(d ->> 'key', '^lc_', ''), '_', ' '))); if d ->> 'key' ~ '(slot|buy|cost|profit)' then return; end if;
    labels := '{"completed_at":"done on"}';
  elsif p_table = 'container_activity_marks' then kind := 'Container'; subj := coalesce(nullif(d ->> 'container_no', '') || ': ', '') || coalesce((select s.label from public._kl_box_steps() s where s.key = d ->> 'key' limit 1), initcap(replace(d ->> 'key', '_', ' '))); labels := '{"completed_at":""}';
  elsif p_table = 'invoices' then if coalesce(d ->> 'type', 'AR') <> 'AR' then return; end if;
    kind := 'Invoice'; subj := coalesce(d ->> 'doc_kind', 'Invoice') || coalesce(' ' || coalesce(nullif(d ->> 'invoice_no', ''), nullif(d ->> 'proforma_no', ''), nullif(d ->> 'erp_ref', '')), ''); labels := '{"status":"status","invoice_no":"number","cancel_reason":"cancelled because"}';
  else return; end if;

  before := null; after := null;
  if p_table in ('kl_do_checks', 'kl_bl_surrenders') then -- one row per booking: what was filled or emptied
    for k, l in select x.key, x.value from jsonb_each_text(labels) x where nullif(coalesce(o, '{}') ->> x.key, '') is distinct from nullif(coalesce(n, '{}') ->> x.key, '') loop
      what := l; before := public.kl_local_date((o ->> k)::timestamptz)::text; after := coalesce(public.kl_local_date((n ->> k)::timestamptz)::text, 'Taken back'); return next;
    end loop; return;
  end if;
  if p_table in ('booking_milestones', 'container_activity_marks') then
    b := public.kl_local_date((o ->> 'completed_at')::timestamptz)::text; a := public.kl_local_date((n ->> 'completed_at')::timestamptz)::text; if b is not distinct from a then return; end if;
    what := subj; before := b; after := coalesce(a, 'Taken back'); return next; return;
  end if;
  if p_action = 'INSERT' then
    what := subj || case p_table when 'bls' then ' made' when 'cro_documents' then ' issued' when 'kl_delivery_orders' then ' issued' when 'booking_documents' then ' uploaded' when 'invoices' then ' made' when 'kl_customs_holds' then ' asked for' when 'bl_amendments' then ' asked for' else '' end;
    if p_table = 'kl_rollovers' then before := concat_ws(' ', n ->> 'old_vessel', n ->> 'old_voyage'); after := concat_ws(' ', n ->> 'new_vessel', n ->> 'new_voyage') || coalesce(': ' || nullif(n ->> 'reason', ''), '');
    else after := case p_table when 'release_overrides' then n ->> 'reason' when 'kl_delivery_orders' then 'valid till ' || to_char((n ->> 'valid_till')::date, 'DD/MM/YYYY') when 'cro_documents' then 'valid till ' || to_char(left(n ->> 'valid_until', 10)::date, 'DD/MM/YYYY') when 'kl_agent_collections' then n ->> 'confirmed_on' when 'kl_customs_holds' then concat_ws(' to ', n ->> 'held_from', n ->> 'held_to') when 'bl_amendments' then n ->> 'reason' end; end if;
    return next; return;
  elsif p_action = 'DELETE' then what := subj || ' removed'; return next; return; end if;
  if p_table = 'bls' and o -> 'current_fields' is distinct from n -> 'current_fields' then what := subj || ': wording changed'; return next; end if;
  for k, l in select x.key, x.value from jsonb_each_text(labels) x where nullif(o ->> x.key, '') is distinct from nullif(n ->> x.key, '') loop
    what := subj || ': ' || l; before := left(nullif(o ->> k, ''), 300); after := left(nullif(n ->> k, ''), 300); return next;
  end loop;
end $function$;

create or replace function public.kl_booking_history(p_booking uuid, p_limit integer default 300) returns table(at timestamptz, who_id uuid, who text, kind text, what text, before text, after text) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_admin boolean := public.is_admin() and public.money_visible(public.auth_tenant_id());
begin
  if v_t is null or not public.feature_on(v_t, 'nv_history') or public._portal_fenced() then return; end if;
  if not public.can_read_nvocc() or not public.acc_gate('kb.audit.view', public.is_admin()) then raise exception 'You have not been given permission to see the history.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc') then return; end if;
  return query
  with a as materialized (
    select l.* from public.audit_log l where l.tenant_id = v_t and l.record_id = p_booking and l.table_name = 'bookings'
    union all select l.* from public.audit_log l where l.tenant_id = v_t and coalesce(l.new_data, l.old_data) ->> 'booking_id' = p_booking::text and l.table_name in ('bls', 'cro_documents', 'kl_delivery_orders', 'kl_customs_holds', 'release_overrides', 'kl_do_checks', 'kl_agent_collections', 'kl_rollovers', 'kl_bl_surrenders', 'booking_documents', 'booking_milestones', 'container_activity_marks', 'invoices', 'booking_charges', 'kl_booking_slot_costs', 'booking_containers', 'bl_amendments')),
  x as (
    select a.changed_at, a.actor_id, coalesce(public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at), 'By system') w, c.kind, c.what, c.before, c.after from a cross join lateral public._kl_change_lines(a.table_name, a.action, a.old_data, a.new_data) c
    union all -- a container put on the booking, and taken off
    select bc.created_at, bc.created_by, coalesce(p.name, 'By system'), 'Container', coalesce(ct.container_no, 'Container') || ' put on', null, null from public.booking_containers bc left join public.containers ct on ct.id = bc.container_id left join public.profiles p on p.id = bc.created_by where bc.booking_id = p_booking and bc.tenant_id = v_t
    union all select bc.released_at, r.actor_id, coalesce(p.name, 'Not recorded'), 'Container', coalesce(ct.container_no, 'Container') || ' taken off', null, coalesce('{"unallocated": "before it was picked up", "removed_from_booking": "removed from the booking", "swapped": "another container took its place", "returned": "it came back empty", "history_backfill": "from the earlier records", "booking_closed": "the booking was closed", "handed_to_import": "it went on to an import booking"}'::jsonb ->> bc.release_reason, nullif(bc.release_reason, '')) from public.booking_containers bc left join public.containers ct on ct.id = bc.container_id
        left join lateral (select a.actor_id from a where a.table_name = 'booking_containers' and a.record_id = bc.id and a.old_data ->> 'released_at' is null and a.new_data ->> 'released_at' is not null limit 1) r on true left join public.profiles p on p.id = r.actor_id
       where bc.booking_id = p_booking and bc.tenant_id = v_t and bc.released_at is not null
    union all select ps.passed_at, ps.passed_by, coalesce(ps.passed_by_name, 'Not recorded'), 'BL', 'BL check passed: ' || coalesce(ps.what, ''), null, ps.reason from public.kl_bl_passes ps join public.bls l on l.id = ps.bl_id where l.booking_id = p_booking and ps.tenant_id = v_t
    union all select sd.changed_at, sd.changed_by, coalesce(sd.changed_by_name, 'Not recorded'), 'Sailing', 'Where the new sailing dates came from' || case when cardinality(sd.ff_ids) + cardinality(sd.booking_ids) > 1 then ' · ' || cardinality(sd.ff_ids) + cardinality(sd.booking_ids) || ' bookings moved' else '' end, null, sd.source || coalesce(': ' || sd.note, '')
      from public.sailing_date_changes sd where sd.booking_ids @> array[p_booking] and sd.tenant_id = v_t
    union all -- what was sold and the slot cost: Admins only
    select a.changed_at, a.actor_id, coalesce(public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at), 'By system'), 'Rates', case a.table_name when 'booking_charges' then 'Charge ' || coalesce(coalesce(a.new_data, a.old_data) ->> 'charge_name', '') else 'Slot cost ' || coalesce(coalesce(a.new_data, a.old_data) ->> 'box_type', '') end,
        concat_ws(' ', a.old_data ->> 'currency', coalesce(a.old_data ->> 'amount', a.old_data ->> 'rate')), concat_ws(' ', a.new_data ->> 'currency', coalesce(a.new_data ->> 'amount', a.new_data ->> 'rate')) from a where v_admin and a.table_name in ('booking_charges', 'kl_booking_slot_costs')
         and coalesce(a.old_data ->> 'amount', a.old_data ->> 'rate', '') is distinct from coalesce(a.new_data ->> 'amount', a.new_data ->> 'rate', ''))
  select x.changed_at, x.actor_id, x.w, x.kind, x.what, nullif(x.before, ''), nullif(x.after, '') from x where x.changed_at is not null order by 1 desc, 4, 5 limit least(greatest(coalesce(p_limit, 300), 1), 500);
end $function$;
revoke all on function public._kl_named(text, text), public._kl_legs_words(jsonb), public._kl_change_lines(text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.kl_booking_history(uuid, integer) from public, anon; grant execute on function public.kl_booking_history(uuid, integer) to authenticated;

insert into public._functions_before (migration, signature, body) values (3690, '(done)', 'select 1');
notify pgrst, 'reload schema';
