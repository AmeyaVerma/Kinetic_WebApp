-- 1612 (RKS MNR pendency report, Ameya 19 Dec): "need a report section in the MNR to make pendency report (containers that have reached POD
-- but havent reached FPOD) like container which have arrived at Nhava sheva but havent reached ICD". For a booking whose POD and FPOD differ
-- the container dates are Port in, Port out, "<FPOD name> in", "<FPOD name> out", Empty return; the FPOD in/out dates did not exist.
-- What changes:
--   1. ff_containers: two new date columns, fpod_in_on and fpod_out_on (empty on every row; nothing is copied or moved).
--   2. set_ff_container_dates(): the same function, with fpod_in_on and fpod_out_on added to the list of dates it may set.
--      No lifecycle step reads them, so ff_container_steps_sync() leaves them alone. Same staff-only rule (1212).
--   3. rks_mnr_boxes(): five columns added at the end (booking fpod name, destination_port_id, fpod_port_id, container fpod_in_on, fpod_out_on).
--      Same gate (can_read_ff + ff_rules_tenant), same open-booking rule, same order, still no amount column. The return type changes,
--      so the function is dropped and made again.
-- No other data changes. Undo: 1612_undo.sql. Check: 1612_proof.sql.

alter table public.ff_containers add column if not exists fpod_in_on date;
alter table public.ff_containers add column if not exists fpod_out_on date;
comment on column public.ff_containers.fpod_in_on is '1612: the day the container reached the booking''s FPOD (an ICD or another final place) when it differs from the POD.';
comment on column public.ff_containers.fpod_out_on is '1612: the day the container left the booking''s FPOD when it differs from the POD.';

create or replace function public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb)
returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; r jsonb; v_cur text; v_new date; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  -- 1212: no tick needed; a signed-in staff person of the booking's company (auth_role is null for an inactive login)
  if auth.uid() is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can change container dates.' using errcode = 'insufficient_privilege';
  end if;
  if p_field not in ('picked_up_on', 'discharged_on', 'port_in_on', 'port_out_on', 'cfs_in_on', 'cfs_out_on', 'empty_dropoff_on', 'empty_pickup_on', 'stuffed_on', 'gate_in_on', 'sailed_on', 'empty_return_on', 'fpod_in_on', 'fpod_out_on') then
    raise exception 'Unknown container date.' using errcode = 'restrict_violation';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.container_dates', '1', true);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_new := nullif(r->>'d', '')::date;
    execute format('select %I::text from public.ff_containers where id = $1 and ff_shipment_id = $2', p_field) into v_cur using (r->>'id')::uuid, p_ff;
    if not found then raise exception 'A container on this list no longer exists. Reload the booking.' using errcode = 'no_data_found'; end if;
    if r ? 'old' and v_cur is distinct from nullif(r->>'old', '') then
      raise exception 'Someone changed a container date since you opened it. Reload the booking and apply your change again.' using errcode = 'serialization_failure';
    end if;
    if v_cur is distinct from v_new::text then
      execute format('update public.ff_containers set %I = $1 where id = $2', p_field) using v_new, (r->>'id')::uuid;
      n := n + 1;
    end if;
  end loop;
  perform public.ff_container_steps_sync(p_ff, p_field);
  perform set_config('app.container_dates', '', true);
  return n;
end $$;

drop function if exists public.rks_mnr_boxes();
create or replace function public.rks_mnr_boxes()
returns table(ff_id uuid, ref text, booking_type text, customer text, shipper text, line_name text, pol text, pod text, cfs_name text,
  booking_containers text, booking_size text, booking_ctype text,
  etd date, eta date, sailed_on date, arrived_fpod_on date, cutoff_on date, export_free_days_pol integer,
  container_id uuid, container_no text, size_type text,
  port_in_on date, port_out_on date, cfs_in_on date, cfs_out_on date, empty_return_on date,
  empty_pickup_on date, stuffed_on date, gate_in_on date, loaded_on date,
  has_eir boolean, damage boolean,
  clock_from date, free_days integer, free_ends_on date, days_left integer, over_days integer,
  hbl_no text, mbl_no text, vessel_name text, voyage_no text,
  seal_no text, custom_seal_no text, gross_weight_kg numeric, packages text, return_depot text, transporter text,
  fpod text, pod_port_id uuid, fpod_port_id uuid, fpod_in_on date, fpod_out_on date)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or auth.uid() is null or not public.can_read_ff() or not public.ff_rules_tenant(v_ten) then return; end if; -- 1264: RKS and Kinetic
  return query
  with det as (select d.* from public._detention_rows(v_ten, false) d)
  select f.id, f.ref, f.booking_type, f.customer_name, f.shipper, f.line_name, f.port_of_loading, f.destination, f.cfs_name,
         f.number_of_containers, f.size_of_container, f.container_type,
         coalesce(f.pol_etd, f.etd)::date, coalesce(f.fpod_eta, f.pod_eta, f.eta)::date,
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t join public.ff_steps_raw(f.id) s on s.id = t.step_id
           where t.ff_shipment_id = f.id and t.unticked_at is null and s.code in ('imp_on_board', 'exp_sailed')),
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t
           where t.ff_shipment_id = f.id and t.unticked_at is null and t.step_name ilike 'Arrived at FPOD%'),
         f.planned_cy_cutoff::date, l.export_free_days_pol,
         c.id, c.container_no, c.size_type,
         c.discharged_on, c.port_out_on, c.cfs_in_on, c.cfs_out_on, c.empty_dropoff_on,
         c.empty_pickup_on, c.stuffed_on, c.gate_in_on, c.sailed_on,
         c.eir_file is not null, c.damage,
         case when f.booking_type = 'Import' then d.discharged_on end, d.free_days, d.free_ends_on, d.days_left, d.over_days,
         f.hbl_no, f.mbl_no, f.vessel_name, f.voyage_no,
         c.seal_no, c.custom_seal_no, c.gross_weight_kg, c.packages, c.return_depot, c.transporter,
         f.fpod, f.destination_port_id, f.fpod_port_id, c.fpod_in_on, c.fpod_out_on
    from public.ff_shipments f
    left join public.ff_containers c on c.ff_shipment_id = f.id
    left join public.lines l on l.id = f.line_id
    left join lateral (select x.* from det x where x.ff_id = f.id and coalesce(x.container_no, '') = coalesce(c.container_no, '') limit 1) d on f.booking_type = 'Import' and c.id is not null
   where f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and f.parent_id is null
     and not coalesce(f.lc_closed, false) and f.booking_type in ('Import', 'Export')
   order by f.ref, c.created_at nulls first;
end $$;

revoke all on function public.rks_mnr_boxes() from public, anon;
grant execute on function public.rks_mnr_boxes() to authenticated;

