-- 0232: Siddharth's 7 Dec changes, batch 2 (booking data). RKS only; Kinetic keeps its behaviour.
--  1. Phase 6:  a voyage in the vessel master holds POL, POL ETA, POL ETD, POD, POD ETA. A booking links to a vessel and a voyage;
--               the three dates come from the voyage and cannot be typed over. A date change in the master reaches every open booking.
--  2. Phase 7:  anyone at RKS may add a line, vessel, voyage, port, package type or container type from a booking: it is usable at once and
--               an Admin approves it. If the Admin declines, the entry is removed and every booking that used it is blanked on that field and
--               flagged to pick again (ff_shipments.master_repick).
--  3. Phase 9:  the CRO alert is added to rks_alerts in 0233 (one rewrite of rks_alerts together with the Phase 21 invoice alerts).
--  4. Phase 11: VGM per container = gross + 2,500 kg (20') or + 4,000 kg (40'), calculated; other sizes are typed for now.
--  5. Phase 14: container activities. Imports: Port in, Port out, CFS in, CFS out, Empty return. Exports: Empty picked up, Port in, Loaded.
--               Dated activities tick the matching lifecycle step (Empty container picked up, Gate-in at port, Empty container returned).
-- Nothing here deletes a real record. The only delete is of a master entry an Admin declines.

-- 1. Vessel master voyages and the booking link ---------------------------------------------------------------------------------------
alter table public.vessel_voyages
  add column if not exists pol text,
  add column if not exists pod text,
  add column if not exists pol_eta date,
  add column if not exists pol_etd date,
  add column if not exists pod_eta date;

alter table public.ff_shipments
  add column if not exists vessel_id uuid references public.vessels(id) on delete set null,
  add column if not exists voyage_id uuid references public.vessel_voyages(id) on delete set null,
  add column if not exists master_repick text[] not null default '{}';
create index if not exists ff_shipments_voyage_id_idx on public.ff_shipments (voyage_id) where voyage_id is not null;
create index if not exists ff_shipments_vessel_id_idx on public.ff_shipments (vessel_id) where vessel_id is not null;

-- The voyage decides the vessel, the voyage number and the three dates. A field picked again clears its "pick again" flag.
create or replace function public.ff_voyage_fill() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v public.vessel_voyages%rowtype; v_name text;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if new.voyage_id is not null then
    select * into v from public.vessel_voyages where id = new.voyage_id;
    if found then
      new.vessel_id := v.vessel_id;
      new.voyage_no := v.voyage;
      new.pol_eta := v.pol_eta; new.pol_etd := v.pol_etd; new.pod_eta := v.pod_eta;
    end if;
  end if;
  if new.vessel_id is not null then
    select name into v_name from public.vessels where id = new.vessel_id;
    if v_name is not null then new.vessel_name := v_name; end if;
  end if;
  if cardinality(new.master_repick) > 0 then
    new.master_repick := array(select f from unnest(new.master_repick) f where not (
         (f = 'line' and new.line_id is not null) or (f = 'vessel' and new.vessel_id is not null) or (f = 'voyage' and new.voyage_id is not null)
      or (f = 'port of receipt' and new.origin_port_id is not null) or (f = 'port of loading' and new.port_of_loading_id is not null)
      or (f = 'port of destination' and new.destination_port_id is not null) or (f = 'package type' and coalesce(new.package_type, '') <> '')));
  end if;
  return new;
end $$;
drop trigger if exists ab_ff_voyage_fill on public.ff_shipments;
create trigger ab_ff_voyage_fill before insert or update on public.ff_shipments for each row execute function public.ff_voyage_fill();

-- A voyage changed in the master reaches every open booking on it (closed and cancelled bookings keep their dates).
create or replace function public.voyage_dates_to_bookings() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.voyage is not distinct from old.voyage and new.pol_eta is not distinct from old.pol_eta and new.pol_etd is not distinct from old.pol_etd
     and new.pod_eta is not distinct from old.pod_eta and new.vessel_id is not distinct from old.vessel_id then return null; end if;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  update public.ff_shipments set voyage_id = voyage_id   -- ff_voyage_fill copies the new values
   where voyage_id = new.id and deleted_at is null and not coalesce(lc_closed, false) and coalesce(workflow_status, '') not in ('Cancelled', 'Closed');
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  return null;
end $$;
drop trigger if exists zz_voyage_dates_to_bookings on public.vessel_voyages;
create trigger zz_voyage_dates_to_bookings after update on public.vessel_voyages for each row execute function public.voyage_dates_to_bookings();

-- 2. Master additions from a booking ---------------------------------------------------------------------------------------------------
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit', 'invoice', 'repair_estimate', 'booking_request',
  'credit_note', 'credit_hold', 'blacklist', 'agent_gate', 'leave_request', 'booking_field_edit', 'ff_field_edit', 'party_document', 'booking_costing', 'portal_account',
  'bl_draft_inputs', 'bl_draft_to_real', 'hs_code_addition', 'document_request', 'amendment_request', 'master_change', 'mark_as_paid', 'document_fee_change',
  'quotation_margin', 'vendor_bill_variance', 'discount', 'invoice_release', 'identity_change', 'hazardous_cargo', 'booking_delete', 'booking_resume', 'booking_reuse',
  'agent_charges', 'soa_reopen', 'soa_no_carry', 'invoice_note', 'detention_waiver_early', 'do_release', 'booking_change',
  'master_addition']::text[]));

create or replace function public.rks_master_add(p_table text, p_values jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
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
end $$;
revoke all on function public.rks_master_add(text, jsonb) from public, anon;
grant execute on function public.rks_master_add(text, jsonb) to authenticated;

-- Approve keeps the entry. Decline removes it and blanks + flags every booking that used it.
create or replace function public.decide_master_addition(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; v_tbl text; v_id uuid; v_name text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_addition';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide a new master entry.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_approve then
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
  end if;
  execute format('delete from public.%I where id = $1 and tenant_id = $2', v_tbl) using v_id, a.tenant_id;
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
revoke all on function public.decide_master_addition(uuid, boolean, text) from public, anon;
grant execute on function public.decide_master_addition(uuid, boolean, text) to authenticated;

create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_note','Credit and debit notes',false),
    ('booking_change','Change of a key booking field',false),
    ('booking_resume','Resume a held booking',false),
    ('booking_reuse','Reuse a held booking',false),
    ('vendor_bill_variance','Vendor bills (purchase invoices)',false),
    ('invoice_release','Release before payment',false),
    ('master_change','New master record',false),
    ('master_addition','Master entry added from a booking (already in use)',false),
    ('portal_account','Portal logins',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('credit_note','Invoice change',false),
    ('mark_as_paid','Payments',false),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('agent_charges','Change to agreed charges',true),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
$$;

-- 4. VGM ------------------------------------------------------------------------------------------------------------------------------
alter table public.ff_containers add column if not exists vgm_kg numeric;

create or replace function public.ff_container_vgm() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid; v_size int;
begin
  select tenant_id into v_ten from public.ff_shipments where id = new.ff_shipment_id;
  if not public.is_rks_tenant(v_ten) then return new; end if;
  select size_ft into v_size from public.container_types where tenant_id = v_ten and name = new.size_type limit 1;
  if v_size is null then v_size := nullif(substring(coalesce(new.size_type, '') from '^\s*(\d{2})'), '')::int; end if;
  if v_size in (20, 40) then
    new.vgm_kg := case when new.gross_weight_kg is null then null else new.gross_weight_kg + case v_size when 20 then 2500 else 4000 end end;
  end if;  -- any other size keeps the typed VGM
  return new;
end $$;
drop trigger if exists ab_ff_container_vgm on public.ff_containers;
create trigger ab_ff_container_vgm before insert or update on public.ff_containers for each row execute function public.ff_container_vgm();

-- 5. Container activities tick the lifecycle --------------------------------------------------------------------------------------------
create or replace function public.tick_from_container_dates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_pat text; v_step uuid; v_total int; v_done int; v_date date;
begin
  if new.skipped or new.done_on is null or auth.uid() is null then return new; end if;
  v_pat := case new.step_key when 'empty_return' then 'Empty%return%' when 'delivery' then 'Delivered%' when 'discharge' then 'Arrived at%'
                             when 'port_in' then 'Gate-in%' when 'empty_pickup' then 'Empty container picked up%' else null end;
  if v_pat is null then return new; end if;
  select count(*) into v_total from public.ff_containers where ff_shipment_id = new.ff_shipment_id;
  select count(*), max(done_on) into v_done, v_date from public.ff_container_activity_marks where ff_shipment_id = new.ff_shipment_id and step_key = new.step_key and not skipped and done_on is not null;
  if v_total = 0 or v_done < v_total then return new; end if;
  select x.id into v_step from public.ff_steps_for(new.ff_shipment_id) x where x.name ilike v_pat limit 1;
  if v_step is null then return new; end if;
  if exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = new.ff_shipment_id and t.step_id = v_step and t.unticked_at is null) then return new; end if;
  begin
    perform public.tick_ff_step(new.ff_shipment_id, v_step, v_date, 'Set from the container dates');
  exception when others then
    perform public.audit_event('CONTAINER_DATE_STEP_NOT_TICKED', 'ff_shipments', new.ff_shipment_id, jsonb_build_object('step', new.step_key, 'why', sqlerrm));
  end;
  return new;
end $$;
