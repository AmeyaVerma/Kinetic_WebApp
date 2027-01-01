-- 4076 (kr/148, siddharth, 1 Jan 2027). RKS and Kinetic, freight and NVOCC.
-- "just show two options when changing a vessel date in one booking: Change for this booking / Change for all bookings with this vessel. Remove the whole reason screen."
-- A booking can now keep its own POL ETA, POL ETD and POD ETA while it stays on its voyage: own_dates on a freight booking, ownDates on a vessel of an NVOCC booking.
--    Cut-offs, berthing and terminal stay shared. "All bookings with this vessel" takes every open booking along again, also one that had its own dates; another voyage ends it too.
-- Where the new dates came from is no longer asked; the history says which of the two was chosen, by whom and when.
-- After 4073. Undo: 4076_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4076) then raise exception '4076 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4073) then raise exception 'Run 4073 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4076: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4076, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- 1. freight: the voyage fills the dates unless the booking has its own
alter table public.ff_shipments add column own_dates boolean not null default false;
grant select (own_dates) on public.ff_shipments to authenticated;
select pg_temp.swap('public.ff_voyage_fill()', '  if new.voyage_id is not null then
    select * into v', '  -- 4076: own dates last as long as the booking is on this voyage
  if new.voyage_id is null or (tg_op = ''UPDATE'' and new.voyage_id is distinct from old.voyage_id) then new.own_dates := false; end if;
  if new.voyage_id is not null then
    select * into v');
select pg_temp.swap('public.ff_voyage_fill()', '      new.pol_eta := v.pol_eta; new.pol_etd := v.pol_etd; new.pod_eta := v.pod_eta;', '      if not new.own_dates then new.pol_eta := v.pol_eta; new.pol_etd := v.pol_etd; new.pod_eta := v.pod_eta; end if;');

-- 2. NVOCC: the same per vessel of the booking
create function public._own_date_keys() returns text[] language sql immutable set search_path = '' as $$ select array['etaOrigin', 'etdOrigin', 'etaDestination'] $$;
select pg_temp.swap('public.kl_leg_from_voyage(jsonb,vessel_voyages,text[],boolean)', '    val := public.kl_voyage_leg_value(v, k);', '    if coalesce(p_leg ->> ''ownDates'', '''') = ''true'' and k = any (public._own_date_keys()) then continue; end if; -- 4076
    val := public.kl_voyage_leg_value(v, k);');
select pg_temp.swap('public.kl_booking_voyage_push()', '  for e in select x from jsonb_array_elements(legs) x loop
    if nullif(e->>''voyageId'', '''') is null then continue; end if;', '  for e in select x from jsonb_array_elements(legs) x loop
    if nullif(e->>''voyageId'', '''') is null then continue; end if;
    if coalesce(e ->> ''ownDates'', '''') = ''true'' then -- 4076: its own dates are not the voyage''s, the rest is
      select e || coalesce(jsonb_object_agg(q.k, x.x -> q.k), ''{}'') into e from unnest(public._own_date_keys()) q(k) cross join lateral (select y x from jsonb_array_elements(oldlegs) y where y ->> ''id'' = e ->> ''id'' limit 1) x;
    end if;');
select pg_temp.swap('public.kl_bk_legs_sync()', '        e := e || jsonb_build_object(''voyageId'', null);', '        e := (e - ''ownDates'') || jsonb_build_object(''voyageId'', null);');
select pg_temp.swap('public.kl_bk_legs_sync()', '        e := e || jsonb_build_object(''voyageId'', vid, ''vesselId''', '        e := (e - ''ownDates'') || jsonb_build_object(''voyageId'', vid, ''vesselId''');

-- 3. "Change for all bookings with this vessel": nobody is asked where the dates came from, and a booking with its own dates comes along
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', '
  if v_src is null then raise exception ''Say where the new dates came from.'' using errcode = ''check_violation''; end if;', '');
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', '    v_old := jsonb_build_object(''pol_eta'', v.pol_eta, ''pol_etd'', v.pol_etd, ''pod_eta'', v.pod_eta);
    if v_old = v_new then return 0; end if;', '    v_old := jsonb_build_object(''pol_eta'', v.pol_eta, ''pol_etd'', v.pol_etd, ''pod_eta'', v.pod_eta);
    if v_old = v_new and not public._own_dates_on(v_t, p_voyage) then return 0; end if;');
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', '-- the voyage waits for an Admin: nothing has moved yet
', '-- the voyage waits for an Admin: nothing has moved yet
    perform public._own_dates_end(v_t, p_voyage);
');
select pg_temp.swap('public.change_sailing_dates(uuid,uuid,date,date,date,jsonb,text,text)', 'left(v_src, 80)', 'left(coalesce(v_src, case when cardinality(v_ids) + cardinality(v_nv) > 1 then ''All bookings with this vessel'' else ''This booking'' end), 80)');

create function public._own_dates_on(p_tenant uuid, p_voyage uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ff_shipments s where s.voyage_id = p_voyage and s.tenant_id = p_tenant and s.own_dates and s.deleted_at is null)
      or exists (select 1 from public.bookings b where b.tenant_id = p_tenant and b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', p_voyage::text, 'ownDates', true))) $$;
create function public._own_dates_end(p_tenant uuid, p_voyage uuid) returns void language plpgsql security definer set search_path = '' as $f$
declare v public.vessel_voyages%rowtype; v_prev text := coalesce(current_setting('app.kl_voyage_push', true), '');
begin
  select * into v from public.vessel_voyages x where x.id = p_voyage and x.tenant_id = p_tenant;
  if not found then return; end if;
  perform set_config('app.key_change', '1', true); perform set_config('app.lifecycle_apply', '1', true);
  update public.ff_shipments s set own_dates = false
   where s.voyage_id = p_voyage and s.tenant_id = p_tenant and s.own_dates and s.deleted_at is null and not coalesce(s.lc_closed, false) and not public.ff_booking_locked(s.id) and coalesce(s.workflow_status, '') not in ('Cancelled', 'Closed');
  perform set_config('app.key_change', '', true); perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.kl_voyage_push', '1', true);
  update public.bookings b set vessel_legs = (select jsonb_agg(case when x ->> 'voyageId' = p_voyage::text then public.kl_leg_from_voyage(x - 'ownDates', v, public._own_date_keys(), false) else x end order by o) from jsonb_array_elements(b.vessel_legs) with ordinality t(x, o))
   where b.tenant_id = p_tenant and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', p_voyage::text, 'ownDates', true));
  perform set_config('app.kl_voyage_push', v_prev, true);
end $f$;

-- 4. "Change for this booking"
create function public.change_booking_dates(p_booking uuid, p_voyage uuid, p_pol_eta date, p_pol_etd date, p_pod_eta date, p_seen jsonb default null) returns integer language plpgsql security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); v public.vessel_voyages%rowtype; s public.ff_shipments%rowtype; n public.bookings%rowtype; legs jsonb; l jsonb; i int; v_old jsonb; v_own boolean := false;
  v_new jsonb := jsonb_build_object('pol_eta', p_pol_eta, 'pol_etd', p_pol_etd, 'pod_eta', p_pod_eta);
  stale constant text := 'Someone changed these dates since you opened the booking. Close this, look at the new dates, then change them again if needed.';
begin
  if auth.uid() is null or v_t is null or not public.feature_on(v_t, 'sailing_dates') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_pol_eta > p_pol_etd then raise exception 'POL ETD (%) is before POL ETA (%). The vessel cannot sail before it reaches the loading port.', public._day(p_pol_etd), public._day(p_pol_eta) using errcode = 'check_violation'; end if;
  if p_pol_etd > p_pod_eta then raise exception 'POD ETA (%) is before POL ETD (%). Change both dates together if the sailing moved.', public._day(p_pod_eta), public._day(p_pol_etd) using errcode = 'check_violation'; end if;
  if p_voyage is not null then
    select * into v from public.vessel_voyages x where x.id = p_voyage and x.tenant_id = v_t;
    if not found then raise exception 'That voyage does not exist.' using errcode = 'no_data_found'; end if;
    v_own := jsonb_build_object('pol_eta', v.pol_eta, 'pol_etd', v.pol_etd, 'pod_eta', v.pod_eta) is distinct from v_new; -- the voyage's own dates again: it follows the voyage again
  end if;
  select * into s from public.ff_shipments x where x.id = p_booking and x.tenant_id = v_t and x.deleted_at is null for update;
  if found then
    if not public.acc_gate('rb.shipment.use', public.auth_role() = 'admin') then raise exception 'You have not been given permission to change the sailing dates.' using errcode = 'insufficient_privilege'; end if;
    if s.voyage_id is distinct from p_voyage then raise exception 'This booking is on another voyage now. Open it again and change the dates there.' using errcode = 'restrict_violation'; end if;
    v_old := jsonb_build_object('pol_eta', public.rks_ist_date(s.pol_eta), 'pol_etd', public.rks_ist_date(s.pol_etd), 'pod_eta', public.rks_ist_date(s.pod_eta));
    if v_old = v_new then return 0; end if;
    if p_seen is not null and p_seen is distinct from v_old then raise exception '%', stale using errcode = 'restrict_violation'; end if;
    update public.ff_shipments set own_dates = v_own, pol_eta = p_pol_eta, pol_etd = p_pol_etd, pod_eta = p_pod_eta where id = p_booking;
    insert into public.sailing_date_changes (tenant_id, voyage_id, ff_ids, source, old_dates, new_dates, changed_by, changed_by_name)
    values (v_t, p_voyage, array[p_booking], 'This booking only', v_old, v_new, auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()));
    return 1;
  end if;
  select * into n from public.bookings x where x.id = p_booking and x.tenant_id = v_t and x.module = 'nvocc' and public.kl_tenant(v_t) for update;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.acc_gate('kb.shipment.use', public.auth_role() = 'admin') then raise exception 'You have not been given permission to change the sailing dates.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(n.cancelled, false) or coalesce(n.voided, false) then raise exception 'This booking is cancelled.' using errcode = 'restrict_violation'; end if;
  legs := case when jsonb_typeof(n.vessel_legs) = 'array' and jsonb_array_length(n.vessel_legs) > 0 then n.vessel_legs else public.kl_flat_leg(n) end;
  select (o - 1)::int, e into i, l from jsonb_array_elements(legs) with ordinality t(e, o) where e ->> 'voyageId' = p_voyage::text order by o limit 1;
  if i is null then raise exception 'This booking is on another voyage now. Open it again and change the dates there.' using errcode = 'restrict_violation'; end if;
  v_old := jsonb_build_object('pol_eta', public.kl_leg_date(l ->> 'etaOrigin'), 'pol_etd', public.kl_leg_date(l ->> 'etdOrigin'), 'pod_eta', public.kl_leg_date(l ->> 'etaDestination'));
  if v_old = v_new then return 0; end if;
  if p_seen is not null and p_seen is distinct from v_old then raise exception '%', stale using errcode = 'restrict_violation'; end if;
  l := (l - 'ownDates') || jsonb_build_object('etaOrigin', p_pol_eta, 'etdOrigin', p_pol_etd, 'etaDestination', p_pod_eta) || case when v_own then '{"ownDates": true}'::jsonb else '{}' end;
  update public.bookings set vessel_legs = jsonb_set(legs, array[i::text], l) where id = p_booking;
  insert into public.sailing_date_changes (tenant_id, voyage_id, booking_ids, source, old_dates, new_dates, changed_by, changed_by_name)
  values (v_t, p_voyage, array[p_booking], 'This booking only', v_old, v_new, auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()));
  return 1;
end $f$;
revoke all on function public._own_dates_on(uuid, uuid), public._own_dates_end(uuid, uuid), public.change_booking_dates(uuid, uuid, date, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.change_booking_dates(uuid, uuid, date, date, date, jsonb) to authenticated, service_role;

-- 5. the history no longer speaks of where the dates came from; the charge day and the box forecast read the booking's own date first
select pg_temp.swap('public._ff_history_lines(uuid,uuid)', 'Where the new sailing dates came from', 'Sailing dates changed');
select pg_temp.swap('public.kl_booking_history(uuid,integer)', 'Where the new sailing dates came from', 'Sailing dates changed');
select pg_temp.swap('public._lc_facts(uuid,uuid,uuid)', 'coalesce(b.shipped_on_board, v_v.pol_etd, v_v.etd, (b.etd at time zone z)::date)', 'coalesce(b.shipped_on_board, (b.etd at time zone z)::date, v_v.pol_etd, v_v.etd)');
select pg_temp.swap('public._lc_facts(uuid,uuid,uuid)', 'coalesce(b.arrival_date, v_v.pod_eta, v_v.eta, (b.eta at time zone z)::date)', 'coalesce(b.arrival_date, (b.eta at time zone z)::date, v_v.pod_eta, v_v.eta)');
select pg_temp.swap('public.kl_box_forecast(integer)', 'case when coalesce(vv.pod_eta, vv.eta, bk.eta) is null', 'case when coalesce(bk.eta, vv.pod_eta, vv.eta) is null');
select pg_temp.swap('public.kl_box_forecast(integer)', 'greatest(coalesce(vv.pod_eta, vv.eta, bk.eta)::date', 'greatest(coalesce(bk.eta, vv.pod_eta, vv.eta)::date');

insert into public._functions_before (migration, signature, body) values (4076, '(done)', 'select 1');
notify pgrst, 'reload schema';
