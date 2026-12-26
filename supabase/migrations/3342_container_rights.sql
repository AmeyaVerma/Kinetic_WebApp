-- 3342 (F37, F41, F47, F48), RKS only.
-- F41: container dates, damage, depot and transporter need the tick "Set container dates on a lifecycle step" (Chitra and Dhananjay hold it; admins always
--      may; Sudarshan does not). It reverses "no tick needed" of 1212 for RKS. Kinetic stays open to its staff.
-- F47: the last day of each container (from the DO, or typed) is saved for the same people; the guard on ff_containers refused it for staff.
-- F48: Chitra and Dhananjay get "Container info tab: do" (number, seal, weight, type, add). Only an admin can remove a container.
-- F37: repair cost, who pays and settled: a new tick, held by Dhananjay; admins always may. Settled needs the repair invoice number and the cost.
insert into public._functions_before (migration, signature, body)
select 3342, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.container_return_dates(uuid,jsonb)', 'public.set_ff_container_dates(uuid,text,jsonb)', 'public.set_ff_container_mnr(uuid,uuid,jsonb)', 'public.set_ff_container_repair(uuid,uuid,jsonb)']) x on conflict do nothing;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
values ('rb.container.repairs.use', 'rks', 'Booking (RKS)', 'Container repairs (cost, who pays, settled): do', 'use', 'rb.container.view', 43) on conflict (key) do nothing;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, x.u::uuid, x.k, '3342: Siddharth, containers' from (values
  ('0137b53c-1264-43df-82ca-938a564fc977', 'rb.container.use'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd', 'rb.container.use'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd', 'rb.container.repairs.use'),
  ('0137b53c-1264-43df-82ca-938a564fc977', 'rb.lifecycle.container_dates.use'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd', 'rb.lifecycle.container_dates.use')) x(u, k) on conflict do nothing;

-- may this person set container dates and damage?
create or replace function public.can_set_container_dates() returns boolean language sql stable security definer set search_path to 'public' as $function$
  select auth.uid() is not null and coalesce(public.auth_role(), 'customer') not in ('customer', 'agent')
     and (not public.is_rks_tenant(public.auth_tenant_id()) or public.can('rb.lifecycle.container_dates.use'))
$function$;
revoke all on function public.can_set_container_dates() from public, anon;
grant execute on function public.can_set_container_dates() to authenticated;

-- an entry with "clear": true takes the container's own last day off again, so it is counted from the DO or the free days (to undo a slip)
create or replace function public.container_return_dates(p_ff uuid, p_dates jsonb) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int; v_bad text;
begin
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (case when public.is_rks_tenant(public.auth_tenant_id()) then public.can_set_container_dates() else public.can('rb.container.use') or public.can('rb.shipment.use') end) then
    raise exception 'You do not have access to change container dates. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
  end if;
  select string_agg(x ->> 'no', ', ') into v_bad from jsonb_array_elements(p_dates) x where x ->> 'valid' ~ '^\d{4}-\d{2}-\d{2}$' and (x ->> 'valid')::date not between current_date - 400 and current_date + 400;
  if v_bad is not null then raise exception 'The last day is more than a year away for %. Check the date.', v_bad using errcode = 'check_violation'; end if;
  if public.is_rks_tenant(public.auth_tenant_id()) then perform set_config('app.container_dates', '1', true); end if; -- the guard on ff_containers asks for another tick; on RKS the right was checked above
  update public.ff_containers c set return_by = z.d from (select public._bl_tight(x ->> 'no') no, max((x ->> 'valid')::date) d from jsonb_array_elements(p_dates) x where x ->> 'valid' ~ '^\d{4}-\d{2}-\d{2}$' or (x ->> 'clear')::boolean group by 1) z
   where c.ff_shipment_id = p_ff and public._bl_tight(c.container_no) = z.no and c.return_by is distinct from z.d;
  get diagnostics n = row_count;
  perform set_config('app.container_dates', '', true);
  return n;
end $function$;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.set_ff_container_dates(uuid,text,jsonb)', $a$  if p_field not in ('picked_up_on',$a$, $b$  if not public.can_set_container_dates() then -- 3342
    raise exception 'You do not have access to change container dates. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
  end if;
  if p_field not in ('picked_up_on',$b$],
    array['public.set_ff_container_mnr(uuid,uuid,jsonb)', $a$  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise$a$, $b$  if not public.can_set_container_dates() then -- 3342
    raise exception 'You do not have access to change container details. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise$b$],
    array['public.set_ff_container_repair(uuid,uuid,jsonb)', $a$  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise$a$, $b$  if not public.can('rb.container.repairs.use') then -- 3342
    raise exception 'You do not have access to change repairs. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise$b$],
    array['public.set_ff_container_repair(uuid,uuid,jsonb)', $a$   where container_id = p_container and tenant_id = v_ten;
end $a$, $b$   where container_id = p_container and tenant_id = v_ten;
  if exists (select 1 from public.ff_container_repairs r where r.container_id = p_container and r.status = 'settled' and (r.invoice_no is null or coalesce(r.damage_cost, 0) <= 0)) then -- 3342
    raise exception 'Enter the repair invoice number and the cost first. A repair is settled against its invoice.' using errcode = 'restrict_violation';
  end if;
end $b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3342: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- only an admin removes a container, also by moving it to another booking. Reusing a booking (its own right) and the system's own work go on as before.
create or replace function public.guard_container_remove() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'UPDATE' and new.ff_shipment_id is not distinct from old.ff_shipment_id then return new; end if;
  if auth.uid() is null or pg_trigger_depth() > 1 or coalesce(current_setting('app.key_change', true), '') = '1' or coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.ff_flag', true), '') = '1'
     or not public.is_rks_tenant(old.tenant_id) or public.is_admin() then return case when tg_op = 'DELETE' then old else new end; end if;
  raise exception 'Only an Admin can remove a container from a booking.' using errcode = 'insufficient_privilege';
end $function$;
revoke all on function public.guard_container_remove() from public, anon, authenticated;
drop trigger if exists a01_guard_container_remove on public.ff_containers;
create trigger a01_guard_container_remove before delete or update of ff_shipment_id on public.ff_containers for each row execute function public.guard_container_remove();
