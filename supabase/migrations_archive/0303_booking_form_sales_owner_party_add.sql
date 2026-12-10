-- 0303: booking form changes (RKS).
-- 1) Sales owner is no longer asked on Add / Reuse booking: the server fills it with the person saving (a Reuse keeps the booking's own sales owner when it has one).
-- 2) Booking party, Shipper, Consignee and Notify party can be added from a booking like a line, vessel or port: usable at once by the adder,
--    visible only to the adder until an Admin approves, and a decline removes it and flags the bookings (same Q7 machinery, now also for parties).
-- Nothing existing is changed; no column is dropped.
begin;

-- 1a) a new booking with no sales owner gets the person saving (was: error "Choose the sales owner.")
create or replace function public.guard_booking_rules()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_in_o boolean; v_in_d boolean;
begin
  if not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' or new.origin is distinct from old.origin or new.destination is distinct from old.destination or new.origin_port_id is distinct from old.origin_port_id or new.destination_port_id is distinct from old.destination_port_id or new.booking_type is distinct from old.booking_type then
    if lower(trim(coalesce(new.origin, ''))) <> '' and lower(trim(coalesce(new.origin, ''))) = lower(trim(coalesce(new.destination, ''))) then
      raise exception 'The loading port and the destination cannot be the same.' using errcode = 'restrict_violation';
    end if;
    if new.origin_port_id is not null and new.destination_port_id is not null and new.origin_port_id = new.destination_port_id then
      raise exception 'The loading port and the destination cannot be the same.' using errcode = 'restrict_violation';
    end if;
    select (p.country ~* '^(india|in|ind)$') into v_in_o from public.sea_ports p where p.id = new.origin_port_id;
    select (p.country ~* '^(india|in|ind)$') into v_in_d from public.sea_ports p where p.id = new.destination_port_id;
    if new.booking_type = 'Import' and v_in_d is false then raise exception 'An Import must end at an Indian port.' using errcode = 'restrict_violation'; end if;
    if new.booking_type = 'Export' and v_in_o is false then raise exception 'An Export must start at an Indian port.' using errcode = 'restrict_violation'; end if;
  end if;
  if tg_op = 'INSERT' and new.sales_owner_id is null and auth.uid() is not null then
    new.sales_owner_id := auth.uid();
  end if;
  if new.booking_party_id is not null and exists (select 1 from public.parties pp where pp.id::text = new.booking_party_id::text and pp.is_test) then new.is_test := true; end if;
  return new;
end $function$;

-- 1b) Reuse: keep the booking's sales owner; if it has none, the person saving
create or replace function public.reuse_booking(p_id uuid, p_new jsonb, p_reason text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; blockers text[]; v_old jsonb; v_me text;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) then raise exception 'Reuse booking is only for RKS bookings.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate('rb.reuse.use', false) then raise exception 'You do not have access to reuse a booking. Ask an Admin to tick "Reuse booking" for you.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  blockers := public.booking_reuse_blockers(p_id);
  if coalesce(array_length(blockers, 1), 0) > 0 then raise exception 'This booking cannot be reused. %', array_to_string(blockers, ' ') using errcode = 'restrict_violation'; end if;
  p_new := coalesce(p_new, '{}'::jsonb) || jsonb_build_object('sales_owner_id', coalesce(nullif(p_new ->> 'sales_owner_id', ''), s.sales_owner_id::text, auth.uid()::text));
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
end $function$;

-- 2a) parties can wait for approval like the other masters: hidden from everyone but the adder (and approvers) until approved
alter table public.parties add column if not exists pending_by uuid;
drop policy if exists q7_pending_hidden on public.parties;
create policy q7_pending_hidden on public.parties as restrictive for select
  using ((pending_by is null) or (pending_by = (select auth.uid())) or (select public.appr_view('master_addition'::text, (public.auth_role() = 'admin'))));

-- 2b) rks_master_add also takes 'parties' (values: name, optional country, roles)
create or replace function public.rks_master_add(p_table text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text; v_ctry text;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('rb.shipment.add_master.use', v_role = 'admin') then raise exception 'You have not been given permission to add new master entries.' using errcode = 'insufficient_privilege'; end if;
  if p_table not in ('lines', 'vessels', 'vessel_voyages', 'sea_ports', 'air_ports', 'package_types', 'container_types', 'parties') then
    raise exception 'That master cannot be added to from here.' using errcode = 'restrict_violation';
  end if;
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
  v_vals := (coalesce(p_values, '{}'::jsonb) - 'id' - 'tenant_id' - 'created_at') || jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten) || case when v_role <> 'admin' then jsonb_build_object('pending_by', auth.uid()) else '{}'::jsonb end;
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
  if v_role <> 'admin' then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_row ->> 'id', v_name,
            'New ' || replace(replace(p_table, '_', ' '), 'vessel voyages', 'voyage') || ': ' || v_name || ' (waiting for approval; only the person who added it can use it)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', p_table, 'id', v_row ->> 'id', 'name', v_name, 'row', v_row));
  end if;
  return (v_row || jsonb_build_object('pending', v_role <> 'admin')) || case when p_table = 'parties' then jsonb_build_object('name', v_name) else '{}'::jsonb end;
end $function$;

-- 2c) a declined party is removed and the bookings that used it are flagged to pick again
create or replace function public.decide_master_addition(p_approval uuid, p_approve boolean, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare a public.approvals%rowtype; v_me text; v_tbl text; v_id uuid; v_name text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_addition';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.appr_use('master_addition', public.auth_role() = 'admin') then raise exception 'Only an Admin can decide a new master entry.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_approve then
    perform set_config('app.master_change_apply', '1', true);
    execute format('update public.%I set pending_by = null where id = $1', a.payload ->> 'table') using (a.payload ->> 'id')::uuid;
    perform set_config('app.master_change_apply', '', true);
    update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
    return;
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation'; end if;
  v_tbl := a.payload ->> 'table'; v_id := (a.payload ->> 'id')::uuid; v_name := a.payload ->> 'name';
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  if v_tbl = 'lines' then
    update public.ff_shipments set line_id = null, line_name = null, master_repick = array(select distinct unnest(master_repick || array['line']))
     where tenant_id = a.tenant_id and (line_id = v_id or (line_id is null and line_name = v_name));
  elsif v_tbl = 'vessels' then
    update public.ff_shipments set vessel_id = null, vessel_name = null, voyage_id = null, voyage_no = null, pol_eta = null, pol_etd = null, pod_eta = null,
           master_repick = array(select distinct unnest(master_repick || array['vessel', 'voyage']))
     where tenant_id = a.tenant_id and (vessel_id = v_id or (vessel_id is null and vessel_name = v_name));
    delete from public.vessel_voyages where vessel_id = v_id and tenant_id = a.tenant_id;
  elsif v_tbl = 'vessel_voyages' then
    update public.ff_shipments set voyage_id = null, voyage_no = null, pol_eta = null, pol_etd = null, pod_eta = null,
           master_repick = array(select distinct unnest(master_repick || array['voyage']))
     where tenant_id = a.tenant_id and voyage_id = v_id;
  elsif v_tbl in ('sea_ports', 'air_ports') then
    update public.ff_shipments set origin_port_id = null, origin = null, master_repick = array(select distinct unnest(master_repick || array['port of receipt']))
     where tenant_id = a.tenant_id and origin_port_id = v_id;
    update public.ff_shipments set port_of_loading_id = null, port_of_loading = null, master_repick = array(select distinct unnest(master_repick || array['port of loading']))
     where tenant_id = a.tenant_id and port_of_loading_id = v_id;
    update public.ff_shipments set destination_port_id = null, destination = null, master_repick = array(select distinct unnest(master_repick || array['port of destination']))
     where tenant_id = a.tenant_id and destination_port_id = v_id;
  elsif v_tbl = 'package_types' then
    update public.ff_shipments set package_type = null, master_repick = array(select distinct unnest(master_repick || array['package type']))
     where tenant_id = a.tenant_id and package_type = v_name;
  elsif v_tbl = 'container_types' then
    update public.ff_shipments s set master_repick = array(select distinct unnest(s.master_repick || array['container type']))
     where s.tenant_id = a.tenant_id and exists (select 1 from public.ff_containers c where c.ff_shipment_id = s.id and c.size_type = v_name);
    update public.ff_containers c set size_type = null from public.ff_shipments s where s.id = c.ff_shipment_id and s.tenant_id = a.tenant_id and c.size_type = v_name;
  elsif v_tbl = 'parties' then
    update public.ff_shipments set booking_party_id = null, customer_id = null, customer_name = null, master_repick = array(select distinct unnest(master_repick || array['booking party']))
     where tenant_id = a.tenant_id and booking_party_id = v_id;
    update public.ff_shipments set shipper_party_id = null, shipper = null, master_repick = array(select distinct unnest(master_repick || array['shipper']))
     where tenant_id = a.tenant_id and shipper_party_id = v_id;
    update public.ff_shipments set consignee_party_id = null, consignee = null, master_repick = array(select distinct unnest(master_repick || array['consignee']))
     where tenant_id = a.tenant_id and consignee_party_id = v_id;
    update public.ff_shipments set notify_party_id = null, notify_party = null, master_repick = array(select distinct unnest(master_repick || array['notify party']))
     where tenant_id = a.tenant_id and notify_party_id = v_id;
  end if;
  execute format('delete from public.%I where id = $1 and tenant_id = $2', v_tbl) using v_id, a.tenant_id;
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $function$;

commit;
