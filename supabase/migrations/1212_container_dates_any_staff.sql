-- 1212 (Ameya 15 Dec, "no approval needed for this"): any staff person can save the container dates of a lifecycle step
-- (Paste from Excel, Fill all rows, one by one) without an Admin tick.
--
-- Why it failed: set_ff_container_dates checked the tick "Set container dates on a lifecycle step" and then wrote each date
-- straight into ff_containers. That table's own guard (guard_key_edit, trigger a0_guard_tab_edit) asks for a second tick,
-- "Container info tab: do" (rb.container.use). RKS staff with the dates tick but not the container tab tick got
-- "You do not have access to change this. Ask an Admin to tick it for you." on every save.
--
-- What changes:
--   1. set_ff_container_dates no longer asks for any tick. It asks for an active staff login in the booking's company
--      (not a customer or agent login). Everything else stays: the booking must be in the person's own company, a closed
--      booking cannot be changed, unknown date fields are refused, and a date someone else changed meanwhile is refused.
--   2. While it writes the dates, it sets app.container_dates for its own transaction, and guard_key_edit lets writes through
--      when that flag is on. So the save, and the step tick or untick it makes when every container has a date, no longer
--      need the Container info tab tick or the Lifecycle tick. The flag is cleared again at the end.
--   3. Nothing else is opened: changing a container itself (number, seal, weights, adding or removing containers) still needs
--      the Container info tab tick, and ticking steps by hand still needs the Lifecycle tick.
-- The tick "Set container dates on a lifecycle step" (rb.lifecycle.container_dates.use) stays in the catalogue but no longer
-- decides anything. Undo: 1212_undo.sql.

-- ───────── 1. the table guard honours the container dates flag ─────────
create or replace function public.guard_key_edit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_ten uuid; v_key text := tg_argv[0]; v_ins text := case when tg_nargs > 1 then tg_argv[1] else null end;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1'
     or coalesce(current_setting('app.key_change', true), '') = '1' or coalesce(current_setting('app.master_change_apply', true), '') = '1'
     or coalesce(current_setting('app.ff_flag', true), '') = '1' or coalesce(current_setting('app.booking_close', true), '') = '1'
     or coalesce(current_setting('app.unlock_fn', true), '') = '1' or coalesce(current_setting('app.discount_apply', true), '') = '1'
     -- 1212: set only inside set_ff_container_dates, for its own writes
     or coalesce(current_setting('app.container_dates', true), '') = '1' then
    return coalesce(new, old);
  end if;
  v_ten := coalesce(nullif(v_row ->> 'tenant_id', '')::uuid, public.auth_tenant_id());
  if not public.ff_rules_tenant(v_ten) then return coalesce(new, old); end if;
  if public.can(v_key) then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and v_ins is not null and public.can(v_ins) then return new; end if;
  raise exception 'You do not have access to change this. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
end $$;

-- ───────── 2. container dates: any staff, no tick ─────────
create or replace function public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare s public.ff_shipments%rowtype; r jsonb; v_cur text; v_new date; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  -- 1212: no tick needed; a signed-in staff person of the booking's company (auth_role is null for an inactive login)
  if auth.uid() is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can change container dates.' using errcode = 'insufficient_privilege';
  end if;
  if p_field not in ('picked_up_on', 'discharged_on', 'port_in_on', 'port_out_on', 'cfs_in_on', 'cfs_out_on', 'empty_dropoff_on', 'empty_pickup_on', 'stuffed_on', 'gate_in_on', 'sailed_on', 'empty_return_on') then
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

revoke all on function public.set_ff_container_dates(uuid, text, jsonb) from public, anon;
grant execute on function public.set_ff_container_dates(uuid, text, jsonb) to authenticated;
