-- 1991 undo (applied on live under the migration name 1990_closed_booking_date_grant): set_ff_container_dates as before 1990; the grants table and helper go.
CREATE OR REPLACE FUNCTION public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
drop function if exists public.my_closed_date_grant_until();
drop table if exists public.closed_date_grants;
