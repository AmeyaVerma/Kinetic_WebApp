-- SQL 4076: a vessel's date changed for one booking or for all bookings with the vessel, RKS and Kinetic, no reason asked. Nothing is kept.
begin;
\ir ../payments/people.sql
create temp table b_ (k text primary key, id uuid); grant select on b_ to public;
create function pg_temp.bid(p text) returns uuid language sql as $$ select b.id from b_ b where b.k = p $$;
create function pg_temp.d(p text) returns text language sql security definer as $$ select concat_ws(' ', public.rks_ist_date(s.pol_etd) - current_date, public.rks_ist_date(s.pod_eta) - current_date, case when s.own_dates then 'own' end) from public.ff_shipments s where s.id = (select b.id from b_ b where b.k = p) $$;
create function pg_temp.n(p text) returns text language sql security definer as $$ select concat_ws(' ', public.kl_local_date(b.etd) - current_date, public.kl_local_date(b.eta) - current_date, case when b.vessel_legs -> 0 ->> 'ownDates' = 'true' then 'own' end, b.vessel_legs -> 0 ->> 'plannedSiCutoff') from public.bookings b where b.id = (select x.id from b_ x where x.k = p) $$;
create function pg_temp.v(p uuid) returns text language sql security definer as $$ select concat_ws(' ', v.pol_etd - current_date, v.pod_eta - current_date) from public.vessel_voyages v where v.id = p $$;
\set V '''00000000-0000-4000-8000-000000407602'''
\set W '''00000000-0000-4000-8000-000000407603'''
\set R '''00000000-0000-4000-8000-000000407604'''
insert into b_ select 'f' || row_number() over (order by ref), id from (select * from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and deleted_at is null and not coalesce(is_test, false) order by ref limit 2) x;
insert into b_ select 'r' || row_number() over (order by ref), id from (select * from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null and not coalesce(is_test, false) and mode like 'Sea%' order by ref desc limit 3) x;
insert into b_ select 'n' || row_number() over (order by booking_ref), id from (select * from public.bookings where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(is_test, false) and direction = 'Export' and not coalesce(cancelled, false) and not coalesce(voided, false) order by booking_ref desc limit 2) x;
set local session_replication_role = replica;
insert into public.vessels (id, tenant_id, name) values ('00000000-0000-4000-8000-000000407601', pg_temp.co('kinetic'), 'TEST SHIP 76'), ('00000000-0000-4000-8000-000000407611', pg_temp.co('rks'), 'TEST SHIP 76');
insert into public.vessel_voyages (id, tenant_id, vessel_id, voyage, pol_etd, pod_eta) values (:V, pg_temp.co('kinetic'), '00000000-0000-4000-8000-000000407601', 'T1', current_date + 5, current_date + 20), (:W, pg_temp.co('kinetic'), '00000000-0000-4000-8000-000000407601', 'T2', current_date + 30, current_date + 45), (:R, pg_temp.co('rks'), '00000000-0000-4000-8000-000000407611', 'T1', current_date + 5, current_date + 20);
update public.ff_shipments s set voyage_id = case when b.k like 'r%' then :R::uuid else :V::uuid end, pol_eta = null, pol_etd = current_date + 5, pod_eta = current_date + 20, lc_closed = false, closed_at = null, workflow_status = null from b_ b where b.id = s.id;
update public.bookings s set voyage_id = :V, shipped_on_board = null, container_details = '[]', etd = (current_date + 5)::timestamp at time zone 'UTC', eta = (current_date + 20)::timestamp at time zone 'UTC',
  vessel_legs = jsonb_build_array(jsonb_build_object('id', 'a', 'voyageId', :V, 'vesselId', '00000000-0000-4000-8000-000000407601', 'vesselName', 'TEST SHIP 76', 'voyageNo', 'T1', 'etdOrigin', current_date + 5, 'etaDestination', current_date + 20)) from b_ b where b.id = s.id;
set local session_replication_role = origin;

-- RKS freight
select pg_temp.be('dha', 'rks');
select pg_temp.eq('staff change one booking, no reason', public.change_booking_dates(pg_temp.bid('r1'), :R, null, current_date + 8, current_date + 24, jsonb_build_object('pol_eta', null, 'pol_etd', current_date + 5, 'pod_eta', current_date + 20)), 1);
select pg_temp.eq('only that one', array[pg_temp.d('r1'), pg_temp.d('r2'), pg_temp.d('r3'), pg_temp.v(:R)], array['8 24 own', '5 20', '5 20', '5 20']);
select pg_temp.no($$select public.change_booking_dates(pg_temp.bid('r1'), '00000000-0000-4000-8000-000000407604', null, current_date + 9, current_date + 24, jsonb_build_object('pol_eta', null, 'pol_etd', current_date + 5, 'pod_eta', current_date + 20))$$, 'Someone changed these dates');
select pg_temp.no($$select public.change_booking_dates(pg_temp.bid('r1'), '00000000-0000-4000-8000-000000407604', null, current_date + 30, current_date + 24)$$, 'before');
select pg_temp.no($$select public.change_booking_dates(pg_temp.bid('r1'), '00000000-0000-4000-8000-000000407602', null, current_date + 9, current_date + 24)$$, 'does not exist');
select pg_temp.no($$select public.change_booking_dates(pg_temp.bid('n1'), '00000000-0000-4000-8000-000000407604', null, current_date + 9, current_date + 24)$$, 'does not exist');
update public.ff_shipments set customer_sheet_remark = 'TEST' where id = pg_temp.bid('r1');
select pg_temp.eq('another save keeps its own dates', pg_temp.d('r1'), '8 24 own');
select pg_temp.eq('all bookings with the vessel, no reason', public.change_sailing_dates(:R, null, null, current_date + 6, current_date + 21, null, null), 3);
select pg_temp.eq('the one with its own dates too', array[pg_temp.d('r1'), pg_temp.d('r2'), pg_temp.d('r3')], array['6 21', '6 21', '6 21']);
select public.change_booking_dates(pg_temp.bid('r2'), :R, null, current_date + 9, current_date + 25);
select pg_temp.eq('the voyage''s own dates for all: the one apart comes back', public.change_sailing_dates(:R, null, null, current_date + 6, current_date + 21, null, null), 3);
select pg_temp.eq('it did', pg_temp.d('r2'), '6 21');
select public.change_booking_dates(pg_temp.bid('r2'), :R, null, current_date + 9, current_date + 25);
select public.change_booking_dates(pg_temp.bid('r2'), :R, null, current_date + 6, current_date + 21);
select pg_temp.eq('typed back to the voyage''s dates it follows again', pg_temp.d('r2'), '6 21');
select public.change_booking_dates(pg_temp.bid('r2'), :R, null, current_date + 9, current_date + 25);
update public.ff_shipments set voyage_id = null, vessel_id = null where id = pg_temp.bid('r2');
update public.ff_shipments set voyage_id = :R where id = pg_temp.bid('r2');
select pg_temp.eq('on a voyage anew it takes the voyage''s dates', pg_temp.d('r2'), '6 21');
select pg_temp.back();
select pg_temp.eq('the history says which', (select string_agg(distinct source, '; ' order by source) from public.sailing_date_changes where voyage_id = :R), 'All bookings with this vessel; This booking only');
select pg_temp.yes('and who', not exists (select 1 from public.sailing_date_changes where voyage_id = :R and (changed_by is null or changed_by_name is null)));

-- Kinetic: freight and NVOCC on one voyage
select pg_temp.be('chi', 'kinetic');
select pg_temp.eq('one NVOCC booking', public.change_booking_dates(pg_temp.bid('n1'), :V, null, current_date + 7, current_date + 23, jsonb_build_object('pol_eta', null, 'pol_etd', current_date + 5, 'pod_eta', current_date + 20)), 1);
select pg_temp.eq('the other NVOCC and the freight bookings stay', array[pg_temp.n('n1'), pg_temp.n('n2'), pg_temp.d('f1'), pg_temp.v(:V)], array['7 23 own', '5 20', '5 20', '5 20']);
update public.bookings set vessel_legs = jsonb_set(vessel_legs, '{0,plannedSiCutoff}', to_jsonb((current_date + 2)::text)) where id = pg_temp.bid('n1');
select pg_temp.eq('a cut-off typed on it is still shared, its dates are not', array[pg_temp.n('n1'), pg_temp.n('n2'), pg_temp.v(:V)], array['7 23 own ' || (current_date + 2), '5 20 ' || (current_date + 2), '5 20']);
update public.bookings set vessel_legs = jsonb_set(vessel_legs, '{0}', vessel_legs -> 0 || jsonb_build_object('ownDates', true, 'etaDestination', current_date + 26)) where id = pg_temp.bid('n2');
select pg_temp.eq('Edit and Save with "this booking"', array[pg_temp.n('n2'), pg_temp.v(:V), pg_temp.d('f1')], array['5 26 own ' || (current_date + 2), '5 20', '5 20']);
select pg_temp.eq('all bookings: freight and NVOCC', public.change_sailing_dates(:V, null, null, current_date + 6, current_date + 20, null, null), 4);
select pg_temp.eq('everyone', array[pg_temp.n('n1'), pg_temp.n('n2'), pg_temp.d('f1'), pg_temp.d('f2')], array['6 20 ' || (current_date + 2), '6 20 ' || (current_date + 2), '6 20', '6 20']);
select public.change_booking_dates(pg_temp.bid('n1'), :V, null, current_date + 7, current_date + 23);
update public.bookings set vessel_legs = jsonb_set(vessel_legs, '{0,voyageId}', to_jsonb(:W::text)) where id = pg_temp.bid('n1');
select pg_temp.eq('another voyage: its dates', pg_temp.n('n1') like '30 45%' and pg_temp.n('n1') not like '%own%', true);
select pg_temp.back();
select pg_temp.eq('nobody signed in may not', has_function_privilege('anon', 'public.change_booking_dates(uuid,uuid,date,date,date,jsonb)', 'execute'), false);
rollback;
