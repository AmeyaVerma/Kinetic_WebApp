/* Siddharth, 23 Dec: "remove closed bookings from mnr's list" and "DO released to customer or not needs to be shown to mnr per booking".
   rks_mnr_boxes looked only at lc_closed; a booking closed the other way (closed_at) stayed. One an Admin has reopened for now still shows. */
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure);
  n := replace(d, 'and not coalesce(f.lc_closed, false) and f.booking_type in', 'and not coalesce(f.lc_closed, false) and (f.closed_at is null or f.reopen_until > now()) and f.booking_type in');
  if n = d then raise exception 'boxes not matched'; end if; execute n;
end $m$;

/* The DO of each open import, from the Lifecycle steps "DO received" and "DO release to CHA" (the customer's CHA). A skipped step is not a release. */
create or replace function public.rks_mnr_do() returns table (ff_id uuid, do_received_on date, do_released_on date)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or auth.uid() is null or not public.can_read_ff() or not public.ff_rules_tenant(v_ten) then return; end if;
  return query
  select f.id, max(coalesce(k.done_on, k.ticked_at::date)) filter (where k.step_name ilike 'DO received%'), max(coalesce(k.done_on, k.ticked_at::date)) filter (where k.step_name ilike 'DO release%')
    from public.ff_shipments f
    left join public.ff_lifecycle_ticks k on k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ilike 'DO rele%' or k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ilike 'DO received%'
   where f.tenant_id = v_ten and f.deleted_at is null and f.booking_type = 'Import' and f.parent_id is null and not coalesce(f.lc_closed, false)
   group by f.id;
end $$;
revoke all on function public.rks_mnr_do() from public, anon;
grant execute on function public.rks_mnr_do() to authenticated;

do $t$
declare t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; u uuid; n int; r record;
begin
  begin
    select m.user_id into u from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = t and p.name = 'Dhananjay' limit 1;
    update public.profiles set active_tenant_id = t where id = u;
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    select count(*) into n from public.rks_mnr_boxes() b join public.ff_shipments f on f.id = b.ff_id where f.closed_at is not null; if n <> 0 then raise exception 'M1 %', n; end if;
    select count(distinct ff_id) into n from public.rks_mnr_boxes(); if n < 40 then raise exception 'M2 %', n; end if;
    select x.* into r from public.rks_mnr_do() x join public.ff_shipments f on f.id = x.ff_id where f.ref = 'RKSF2627000014' and f.tenant_id = t; if r.do_released_on is null or r.do_received_on is null then raise exception 'M3 %', r; end if;
    select x.* into r from public.rks_mnr_do() x join public.ff_shipments f on f.id = x.ff_id where f.ref = 'RKSF2627000010' and f.tenant_id = t; if r.ff_id is null or r.do_released_on is not null then raise exception 'M4 %', r; end if;
    if (select count(*) from public.rks_mnr_do()) <> (select count(distinct ff_id) from public.rks_mnr_do()) then raise exception 'M5'; end if;
    perform set_config('request.jwt.claims', '', true);
    if exists (select 1 from public.rks_mnr_do()) then raise exception 'M6'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
