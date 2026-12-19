-- 1991 · (numbered 1990 when applied on live 19 Dec 4:47pm IST as migration 1990_closed_booking_date_grant; renamed because 1990 was taken) RKS: a named staff login may set container dates on closed bookings until a set time (19 Dec, Ameya: "please allow dhananjay
-- to edit dates for the closed bookings only till monday"). Closed bookings otherwise stay Admin only (guard_closed_booking, 1016).
-- Narrow on purpose: only set_ff_container_dates honours the grant (the container dates, and the step tick they drive). Every other
-- change to a closed booking is still refused. The grant ends by itself at `until`; nothing to switch off. Undo: 1991_undo.sql.

create table if not exists public.closed_date_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  until timestamptz not null,
  reason text,
  granted_by text not null default 'Admin',
  created_at timestamptz not null default now()
);
alter table public.closed_date_grants enable row level security;
drop policy if exists closed_date_grants_read on public.closed_date_grants;
create policy closed_date_grants_read on public.closed_date_grants for select
  using (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.auth_role() = 'admin'));
revoke insert, update, delete on public.closed_date_grants from anon, authenticated;

-- the screen asks this to know whether to show the date boxes on a closed booking (null = no grant)
create or replace function public.my_closed_date_grant_until()
returns timestamptz language sql stable security definer set search_path to 'public' as $$
  select max(g.until) from public.closed_date_grants g
   where g.user_id = auth.uid() and g.tenant_id = public.auth_tenant_id() and g.until > now()
$$;
revoke all on function public.my_closed_date_grant_until() from public, anon;
grant execute on function public.my_closed_date_grant_until() to authenticated;

-- set_ff_container_dates: as live before 1991, plus the grant (marked 1990 in the applied text)
CREATE OR REPLACE FUNCTION public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; r jsonb; v_cur text; v_new date; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_grant boolean := false;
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
  -- 1990: a login with an unexpired grant may set container dates on a closed booking (this call only)
  if public.ff_booking_locked(p_ff) and exists (select 1 from public.closed_date_grants g where g.user_id = auth.uid() and g.tenant_id = s.tenant_id and g.until > now()) then
    v_grant := true;
    perform set_config('app.booking_close', '1', true);
  end if;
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
  if v_grant then perform set_config('app.booking_close', '', true); end if;
  return n;
end $function$;

-- Ameya 19 Dec: Dhananjay, until the end of Monday 21 Dec (India time)
insert into public.closed_date_grants (tenant_id, user_id, until, reason, granted_by)
select p.tenant_id, p.id, timestamptz '2026-12-21 23:59:59+05:30', 'Container dates on closed bookings, till Monday (Ameya, 19 Dec)', 'Ameya'
  from public.profiles p where p.id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd'
   and not exists (select 1 from public.closed_date_grants g where g.user_id = p.id and g.until = timestamptz '2026-12-21 23:59:59+05:30');
