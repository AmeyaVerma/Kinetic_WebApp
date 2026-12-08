-- 0289 Q7: adding to a master from a booking (Quick Changes 7). RKS only.
--  1. rks_master_add now needs the tick "Masters: add (needs approval)" (rb.shipment.add_master.use). Admin always may. Off for staff until Admin ticks it.
--  2. merge_master_addition: Admin merges a new entry into an existing one. Every booking that used it is moved to the chosen entry (no retyping),
--     the new entry is removed, and the approval is kept as Rejected with the reason "Merged into ...".
--  3. The tick is renamed in the catalogue so Users and roles shows "Masters: add (needs approval)".
begin;

update public.access_catalogue set label = 'Masters: add (needs approval): do' where key = 'rb.shipment.add_master.use';

create or replace function public.rks_master_add(p_table text, p_values jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('rb.shipment.add_master.use', v_role = 'admin') then raise exception 'You have not been given permission to add new master entries.' using errcode = 'insufficient_privilege'; end if;
  if p_table not in ('lines', 'vessels', 'vessel_voyages', 'sea_ports', 'air_ports', 'package_types', 'container_types') then
    raise exception 'That master cannot be added to from here.' using errcode = 'restrict_violation';
  end if;
  v_vals := (coalesce(p_values, '{}'::jsonb) - 'id' - 'tenant_id' - 'created_at') || jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten);
  v_name := coalesce(v_vals ->> 'name', v_vals ->> 'voyage');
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
    select name into v_me from public.profiles where id = auth.uid();
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_row ->> 'id', v_name,
            'New ' || replace(replace(p_table, '_', ' '), 'vessel voyages', 'voyage') || ': ' || v_name || ' (already usable)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', p_table, 'id', v_row ->> 'id', 'name', v_name, 'row', v_row));
  end if;
  return v_row || jsonb_build_object('pending', v_role <> 'admin');
end $function$;

create or replace function public.merge_master_addition(p_approval uuid, p_into uuid, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare a public.approvals%rowtype; v_me text; v_tbl text; v_id uuid; v_name text; v_tname text; v_n int := 0; c int;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_addition';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.appr_use('master_addition', public.auth_role() = 'admin') then raise exception 'Only an Admin can decide a new master entry.' using errcode = 'insufficient_privilege'; end if;
  v_tbl := a.payload ->> 'table'; v_id := (a.payload ->> 'id')::uuid; v_name := a.payload ->> 'name';
  if p_into is null or p_into = v_id then raise exception 'Pick a different, existing entry to merge into.' using errcode = 'check_violation'; end if;
  if v_tbl not in ('lines', 'vessels', 'sea_ports', 'air_ports', 'package_types', 'container_types') then
    raise exception 'This kind of entry cannot be merged; reject it or approve it.' using errcode = 'restrict_violation';
  end if;
  execute format('select %s from public.%I where id = $1 and tenant_id = $2', case v_tbl when 'package_types' then 'code' else 'name' end, v_tbl) into v_tname using p_into, a.tenant_id;
  if v_tname is null then raise exception 'The entry to merge into does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  if v_tbl = 'lines' then
    update public.ff_shipments set line_id = p_into, line_name = v_tname where tenant_id = a.tenant_id and (line_id = v_id or (line_id is null and line_name = v_name));
    get diagnostics c = row_count; v_n := v_n + c;
  elsif v_tbl = 'vessels' then
    -- the new vessel's voyages go with it, so the booking picks its voyage again on the chosen vessel
    update public.ff_shipments set vessel_id = p_into, vessel_name = v_tname, voyage_id = null, voyage_no = null, pol_eta = null, pol_etd = null, pod_eta = null,
           master_repick = array(select distinct unnest(master_repick || array['voyage']))
     where tenant_id = a.tenant_id and (vessel_id = v_id or (vessel_id is null and vessel_name = v_name));
    get diagnostics c = row_count; v_n := v_n + c;
    delete from public.vessel_voyages where vessel_id = v_id and tenant_id = a.tenant_id;
  elsif v_tbl in ('sea_ports', 'air_ports') then
    update public.ff_shipments set origin_port_id = p_into, origin = v_tname where tenant_id = a.tenant_id and origin_port_id = v_id;
    get diagnostics c = row_count; v_n := v_n + c;
    update public.ff_shipments set port_of_loading_id = p_into, port_of_loading = v_tname where tenant_id = a.tenant_id and port_of_loading_id = v_id;
    get diagnostics c = row_count; v_n := v_n + c;
    update public.ff_shipments set destination_port_id = p_into, destination = v_tname where tenant_id = a.tenant_id and destination_port_id = v_id;
    get diagnostics c = row_count; v_n := v_n + c;
  elsif v_tbl = 'package_types' then
    update public.ff_shipments set package_type = v_tname where tenant_id = a.tenant_id and package_type = v_name;
    get diagnostics c = row_count; v_n := v_n + c;
  elsif v_tbl = 'container_types' then
    update public.ff_containers k set size_type = v_tname from public.ff_shipments s where s.id = k.ff_shipment_id and s.tenant_id = a.tenant_id and k.size_type = v_name;
    get diagnostics c = row_count; v_n := v_n + c;
  end if;
  execute format('delete from public.%I where id = $1 and tenant_id = $2', v_tbl) using v_id, a.tenant_id;
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Rejected', reject_reason = coalesce(nullif(trim(p_reason), ''), 'Merged into ' || v_tname) || ' (merged into ' || v_tname || ', ' || v_n || ' place(s) moved)',
         decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $function$;
revoke all on function public.merge_master_addition(uuid, uuid, text) from public, anon;
grant execute on function public.merge_master_addition(uuid, uuid, text) to authenticated;

commit;
