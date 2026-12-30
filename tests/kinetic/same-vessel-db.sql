-- SQL 4071: one change of a vessel's dates moves every booking on it, also when the vessel is not in the vessel list. RKS and Kinetic. Nothing is kept.
begin;
\ir ../payments/people.sql
create temp table b_ (k text primary key, id uuid, ref text, co text); grant select on b_ to public;
create function pg_temp.d(p text) returns text language sql security definer as $$ select concat_ws(' ', public.rks_ist_date(s.pol_etd), public.rks_ist_date(s.pod_eta)) from public.ff_shipments s where s.id = (select b.id from b_ b where b.k = p) $$;
create function pg_temp.bid(p text) returns uuid language sql as $$ select b.id from b_ b where b.k = p $$;
create function pg_temp.moves(p text) returns text language sql as $$ select string_agg(b.k || case when m.follows then '' else ': ' || m.why end, ', ' order by b.k) from public.sailing_moves(pg_temp.bid(p)) m join b_ b on b.id = m.id $$;
create function pg_temp.go(p text, e date, a date, o text) returns integer language sql as $$ select public.change_sailing_dates(null, pg_temp.bid(p), null, e, a, jsonb_build_object('pol_eta', null, 'pol_etd', split_part(o, ' ', 1), 'pod_eta', split_part(o, ' ', 2)), 'Line''s website', null) $$;
select pg_temp.eq('one vessel, one voyage, one port however typed', array[public._sail_key('M.V. Med-Beykoz') = public._sail_key('MED BEYKOZ'), public._sail_key('AX 650R') = public._sail_key('ax650r'), public._sail_port('Jawaharlal Nehru (Nhava Sheva)') = public._sail_port('NHAVA SHEVA'), public._sail_key('MVX ONE') = public._sail_key('X ONE')], array[true, true, true, false]);

insert into b_ select 'k' || row_number() over (order by ref), id, ref, 'kinetic' from (select * from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and deleted_at is null and not coalesce(is_test, false) order by ref limit 6) x;
insert into b_ select 'r' || row_number() over (order by ref), id, ref, 'rks' from (select * from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null and not coalesce(is_test, false) and mode like 'Sea%' order by ref desc limit 3) x;
set local session_replication_role = replica;
update public.ff_shipments s set voyage_id = null, vessel_id = null, vessel_name = 'TEST SHIP', voyage_no = 'T1', port_of_loading = 'Antalya', origin = 'Antalya', destination = 'Nhava Sheva', pol_eta = null, pol_etd = current_date + 5, pod_eta = current_date + 40, lc_closed = false, closed_at = null, workflow_status = null from b_ b where b.id = s.id;
update public.ff_shipments set vessel_name = 'm.v. Test Ship', voyage_no = 't-1' where id = pg_temp.bid('k2');
update public.ff_shipments set voyage_no = null where id = pg_temp.bid('k3');
update public.ff_shipments set voyage_no = 'T2' where id = pg_temp.bid('k4');
update public.ff_shipments set destination = 'Mundra' where id = pg_temp.bid('k5');
update public.ff_shipments set workflow_status = 'Cancelled' where id = pg_temp.bid('k6');
update public.ff_shipments set voyage_no = null where id in (pg_temp.bid('r1'), pg_temp.bid('r2')); update public.ff_shipments set voyage_no = null, pol_etd = current_date + 9 where id = pg_temp.bid('r3');
set local session_replication_role = origin;

select pg_temp.be('chi', 'kinetic');
select pg_temp.eq('the window names them, another voyage not', pg_temp.moves('k1'), 'k1, k2, k3, k5: Another port of discharge, k6: Cancelled');
select pg_temp.no($$select pg_temp.go('k1', current_date + 45, current_date + 42, pg_temp.d('k1'))$$, 'before');
select pg_temp.no($$select pg_temp.go('k1', current_date + 8, current_date + 46, current_date::text || ' ' || current_date)$$, 'Someone changed these dates');
select pg_temp.eq('Chitra changes it once, three bookings move', pg_temp.go('k1', current_date + 8, current_date + 46, pg_temp.d('k1')), 3);
select pg_temp.eq('all three show the new dates', array[pg_temp.d('k1'), pg_temp.d('k2'), pg_temp.d('k3')], array_fill(concat_ws(' ', current_date + 8, current_date + 46), array[3]));
select pg_temp.eq('the others keep theirs', array[pg_temp.d('k4'), pg_temp.d('k5'), pg_temp.d('k6')], array_fill(concat_ws(' ', current_date + 5, current_date + 40), array[3]));
select pg_temp.eq('RKS bookings on the same vessel are not touched', pg_temp.d('r1'), concat_ws(' ', current_date + 5, current_date + 40));
select pg_temp.eq('the same dates again change nothing', pg_temp.go('k1', current_date + 8, current_date + 46, pg_temp.d('k1')), 0);
select pg_temp.no($$select * from public.sailing_moves(pg_temp.bid('r1')) m, lateral (select 1 / count(*) from public.sailing_moves(pg_temp.bid('r1'))) z$$, 'division by zero');
select pg_temp.back();
select pg_temp.eq('the change stands in the history of all three', (select count(*) from b_ b where b.k in ('k1', 'k2', 'k3') and exists (select 1 from public.sailing_date_changes c where c.ff_ids @> array[b.id] and c.changed_at = now())), 3::bigint);

select pg_temp.be('dha', 'rks');
select pg_temp.eq('without a voyage number: the same ETD', pg_temp.moves('r1'), 'r1, r2');
select pg_temp.eq('at RKS too, only the ETA changed', pg_temp.go('r2', current_date + 5, current_date + 44, pg_temp.d('r2')), 2);
select pg_temp.eq('both', array[pg_temp.d('r1'), pg_temp.d('r2'), pg_temp.d('r3')], array[concat_ws(' ', current_date + 5, current_date + 44), concat_ws(' ', current_date + 5, current_date + 44), concat_ws(' ', current_date + 9, current_date + 40)]);
select pg_temp.back();

-- a voyage of the vessel list takes the bookings along that only typed it
set local session_replication_role = replica;
insert into public.vessels (id, tenant_id, name) values ('00000000-0000-4000-8000-000000407101', pg_temp.co('kinetic'), 'TEST SHIP');
insert into public.vessel_voyages (id, tenant_id, vessel_id, voyage, pol, pod, pol_etd, pod_eta) values ('00000000-0000-4000-8000-000000407102', pg_temp.co('kinetic'), '00000000-0000-4000-8000-000000407101', 'T1', 'ANTALYA', 'JNPT', current_date + 8, current_date + 46);
set local session_replication_role = origin;
select pg_temp.be('sid', 'kinetic');
select pg_temp.eq('they are named on the voyage', (select string_agg(b.k, ', ' order by b.k) from public.voyage_moves('00000000-0000-4000-8000-000000407102') m join b_ b on b.id = m.id where m.follows), 'k1, k2, k3');
select pg_temp.eq('and move with it', public.change_sailing_dates('00000000-0000-4000-8000-000000407102', null, null, current_date + 10, current_date + 48, null, 'Email from the line'), 3);
select pg_temp.eq('dates of the voyage', pg_temp.d('k2'), concat_ws(' ', current_date + 10, current_date + 48));
select pg_temp.back();
rollback;
