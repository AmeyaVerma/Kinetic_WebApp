-- Undo for 1212: puts back the two functions exactly as they were on live on 15 Dec before 1212 (bodies read from live).
-- After this, set_ff_container_dates needs the tick "Set container dates on a lifecycle step" again, and its writes need the Container info tab tick.

CREATE OR REPLACE FUNCTION public.guard_key_edit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_ten uuid; v_key text := tg_argv[0]; v_ins text := case when tg_nargs > 1 then tg_argv[1] else null end;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1'
     or coalesce(current_setting('app.key_change', true), '') = '1' or coalesce(current_setting('app.master_change_apply', true), '') = '1'
     or coalesce(current_setting('app.ff_flag', true), '') = '1' or coalesce(current_setting('app.booking_close', true), '') = '1'
     or coalesce(current_setting('app.unlock_fn', true), '') = '1' or coalesce(current_setting('app.discount_apply', true), '') = '1' then
    return coalesce(new, old);
  end if;
  v_ten := coalesce(nullif(v_row ->> 'tenant_id', '')::uuid, public.auth_tenant_id());
  if not public.ff_rules_tenant(v_ten) then return coalesce(new, old); end if;
  if public.can(v_key) then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and v_ins is not null and public.can(v_ins) then return new; end if;
  raise exception 'You do not have access to change this. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
end $function$

;

CREATE OR REPLACE FUNCTION public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; r jsonb; v_cur text; v_new date; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.acc_gate('rb.lifecycle.container_dates.use', false) then raise exception 'You do not have access to change container dates. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if p_field not in ('picked_up_on', 'discharged_on', 'port_in_on', 'port_out_on', 'cfs_in_on', 'cfs_out_on', 'empty_dropoff_on', 'empty_pickup_on', 'stuffed_on', 'gate_in_on', 'sailed_on', 'empty_return_on') then
    raise exception 'Unknown container date.' using errcode = 'restrict_violation';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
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
  return n;
end $function$

;
