-- A second run stops here and changes nothing; 4071_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4071 and signature = '(done)') then raise exception '4071 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4071 (siddharth, 30 Dec 2026): one change of a vessel's dates moves every booking on it, also when the vessel was typed on the bookings and is not in the vessel list. Until now
-- "Change sailing dates" moved only the booking it was opened on (MED BEYKOZ AX650R at Kinetic was changed three times for three bookings). RKS and Kinetic freight; NVOCC bookings are
-- always on a voyage of the vessel list and move with it.
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '4071: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4071, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- 'M.V. Med-Beykoz' and 'MED BEYKOZ' are one vessel, 'AX 650R' and 'AX650R' one voyage
create or replace function public._sail_key(p text) returns text language sql immutable set search_path to 'public' as $$
  select nullif(regexp_replace(regexp_replace(upper(coalesce(p, '')), '^\s*M[./ ]?\s?[VT][. ]\s*', ''), '[^A-Z0-9]', '', 'g'), '') $$;
create or replace function public._sail_port(p text) returns text language sql immutable set search_path to 'public' as $$
  select case when p ~* 'nhava|jawaharlal|jnpt' then 'NHAVASHEVA' else public._sail_key(split_part(p, '(', 1)) end $$;

-- The freight bookings that sail with this one (p_ff), or with this voyage of the vessel list (p_voyage), but are on no voyage of the list themselves. Same vessel and same voyage number;
-- without a number on one of them, the same ETD. Another port of loading or discharge has other dates, so that booking is named and keeps its own.
create or replace function public._same_sailing(p_tenant uuid, p_ff uuid, p_voyage uuid) returns table(id uuid, follows boolean, why text) language sql stable security definer set search_path to 'public' as $function$
  with me as (
    select public._sail_key(s.vessel_name) ves, public._sail_key(s.voyage_no) voy, public._sail_port(coalesce(s.port_of_loading, s.origin)) pol, public._sail_port(s.destination) pod, public.rks_ist_date(s.pol_etd) etd
      from public.ff_shipments s where s.id = p_ff and s.tenant_id = p_tenant and s.voyage_id is null and s.deleted_at is null and p_voyage is null
    union all select public._sail_key(x.name), public._sail_key(v.voyage), public._sail_port(v.pol), public._sail_port(v.pod), v.pol_etd
      from public.vessel_voyages v join public.vessels x on x.id = v.vessel_id where v.id = p_voyage and v.tenant_id = p_tenant)
  select s.id, w.why is null, w.why from me join public.ff_shipments s on s.tenant_id = p_tenant and s.voyage_id is null and s.deleted_at is null and not coalesce(s.is_test, false) and s.id is distinct from p_ff
      and public._sail_key(s.vessel_name) = me.ves
      and case when me.voy is not null and public._sail_key(s.voyage_no) is not null then public._sail_key(s.voyage_no) = me.voy else public.rks_ist_date(s.pol_etd) = me.etd end
    cross join lateral (select case when coalesce(s.workflow_status, '') = 'Cancelled' then 'Cancelled' when coalesce(s.lc_closed, false) or public.ff_booking_locked(s.id) or coalesce(s.workflow_status, '') = 'Closed' then 'Closed' when me.pol is null or me.pod is null then 'Its ports are not known'
      when public._sail_port(coalesce(s.port_of_loading, s.origin)) is distinct from me.pol then 'Another port of loading' when public._sail_port(s.destination) is distinct from me.pod then 'Another port of discharge' end why) w $function$;
revoke all on function public._sail_key(text), public._sail_port(text), public._same_sailing(uuid, uuid, uuid) from public, anon, authenticated;

-- the bookings the window names for a booking that is on no voyage of the list: itself first
create or replace function public.sailing_moves(p_ff uuid) returns table (id uuid, ref text, customer_name text, booking_type text, pol text, pod text, boxes integer, follows boolean, why text) language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public.feature_on(v_t, 'sailing_dates') or not public.can_read_ff() or public._portal_fenced() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query select s.id, s.ref, s.customer_name, s.booking_type, coalesce(s.port_of_loading, s.origin), s.destination, (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id), x.follows, x.why
    from (select p_ff bid, true follows, null::text why union all select t.id, t.follows, t.why from public._same_sailing(v_t, p_ff, null) t) x
    join public.ff_shipments s on s.id = x.bid where s.tenant_id = v_t and s.deleted_at is null order by (s.id = p_ff) desc, 8 desc, s.ref;
end $$;
revoke all on function public.sailing_moves(uuid) from public, anon;
grant execute on function public.sailing_moves(uuid) to authenticated;

-- a voyage of the list names them too
select pg_temp.swap('public.voyage_moves(uuid)', $a$ and not coalesce(s.is_test, false)
    union all select b.id$a$, $b$ and not coalesce(s.is_test, false)
    union all select s.id, s.ref, s.customer_name, s.booking_type, coalesce(s.port_of_loading, s.origin), s.destination, (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id), x.follows, x.why
    from public._same_sailing(v_t, null, p_voyage) x join public.ff_shipments s on s.id = x.id where public.feature_on(v_t, 'sailing_dates')
    union all select b.id$b$);

-- they take the dates that changed; a date nobody touched stays as it is on each booking. Like the bookings of a voyage, without asking for the reason an invoiced booking needs.
create or replace function public._same_sailing_move(p_tenant uuid, p_ids uuid[], p_old jsonb, p_new jsonb) returns void language plpgsql security definer set search_path to 'public' as $function$
declare r record; k0 text := coalesce(current_setting('app.key_change', true), ''); l0 text := coalesce(current_setting('app.lifecycle_apply', true), '');
begin
  perform set_config('app.key_change', '1', true); perform set_config('app.lifecycle_apply', '1', true);
  for r in select s.id, s.ref from public.ff_shipments s where s.id = any (p_ids) and s.tenant_id = p_tenant order by s.id for update loop
    begin
      update public.ff_shipments set pol_eta = case when p_old -> 'pol_eta' is distinct from p_new -> 'pol_eta' then (p_new ->> 'pol_eta')::date else pol_eta end,
        pol_etd = case when p_old -> 'pol_etd' is distinct from p_new -> 'pol_etd' then (p_new ->> 'pol_etd')::date else pol_etd end,
        pod_eta = case when p_old -> 'pod_eta' is distinct from p_new -> 'pod_eta' then (p_new ->> 'pod_eta')::date else pod_eta end where id = r.id;
    exception when check_violation or restrict_violation or raise_exception or insufficient_privilege then raise exception '%, on the same vessel: % Nothing was changed.', r.ref, sqlerrm using errcode = 'restrict_violation'; end;
  end loop;
  perform set_config('app.key_change', k0, true); perform set_config('app.lifecycle_apply', l0, true);
end $function$;
revoke all on function public._same_sailing_move(uuid, uuid[], jsonb, jsonb) from public, anon, authenticated;

select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$v_ids uuid[]; v_nv$a$, $b$v_ids uuid[]; v_same uuid[] := '{}'; v_nv$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$    if v_old = v_new then return 0; end if;
    perform public.set_voyage_dates_seen($a$, $b$    if v_old = v_new then return 0; end if;
    v_same := array(select x.id from public._same_sailing(v_t, null, p_voyage) x where x.follows);
    perform public.set_voyage_dates_seen($b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$    update public.ff_shipments set pol_eta = p_pol_eta$a$, $b$    v_same := array(select x.id from public._same_sailing(v_t, p_ff, null) x where x.follows); -- before the update: without a voyage number they are found by the old ETD
    update public.ff_shipments set pol_eta = p_pol_eta$b$);
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', $a$  insert into public.sailing_date_changes ($a$, $b$  if cardinality(v_same) > 0 then perform public._same_sailing_move(v_t, v_same, v_old, v_new); v_ids := v_ids || v_same; end if;
  insert into public.sailing_date_changes ($b$);

insert into public._functions_before (migration, signature, body) values (4071, '(done)', 'select 1');
notify pgrst, 'reload schema';
