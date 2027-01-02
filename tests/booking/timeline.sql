-- SQL 4090 (kr/167): the booking timeline: changes and delays kept by the database, reasons typed on the Lifecycle. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('nv', b.id) from public.bookings b where b.booking_ref = 'KLNVO2627000063' \gset
set local session_replication_role = replica;
insert into public.lines (id, tenant_id, name) values ('00000000-0000-4000-8000-000000167001', pg_temp.co('rks'), 'TEST Line A'), ('00000000-0000-4000-8000-000000167002', pg_temp.co('rks'), 'TEST Line B');
update public.ff_shipments set line_id = '00000000-0000-4000-8000-000000167001', line_name = 'TEST Line A', line_booking_no = null, pol_eta = null, fpod_eta = null, mbl_date = null, hbl_date = null, pol_etd = current_date - 10, etd = current_date - 10, pod_eta = current_date + 5, eta = current_date + 5,
  dsr_booking_request_sent = current_date - 30, dsr_booking_confirmed = current_date - 27, dsr_actual_arrival = null, workflow_status = 'Booked', closed_at = null, lc_closed = false, cancelled_at = null where id = pg_temp.id('ff');
update public.bookings set shipping_line = 'TEST Line A', cancelled = false where id = pg_temp.id('nv');
delete from public.booking_timeline where tenant_id in (pg_temp.co('rks'), pg_temp.co('kinetic'));
set local session_replication_role = origin;
-- the trigger is what is tested, not the booking's own guards: saved as the database, the way a nightly job saves
create temp view t_ as select kind, was, now_is, days, reason, old, id from public.booking_timeline where ff_shipment_id = pg_temp.id('ff') order by at; 
update public.ff_shipments set line_booking_no = 'TESTBKG1' where id = pg_temp.id('ff');
select pg_temp.eq('a booking number filled in for the first time is no change', (select count(*) from t_)::int, 0);
update public.ff_shipments set line_booking_no = 'TESTBKG2' where id = pg_temp.id('ff');
update public.ff_shipments set line_booking_no = 'TESTBKG3' where id = pg_temp.id('ff');
select pg_temp.eq('two changes on one day are one entry', (select string_agg(was #>> '{}' || '>' || (now_is #>> '{}'), ',') from t_), 'TESTBKG1>TESTBKG3');
update public.ff_shipments set line_booking_no = 'TESTBKG1' where id = pg_temp.id('ff');
select pg_temp.eq('changed back, the entry goes', (select count(*) from t_)::int, 0);
update public.ff_shipments set line_booking_no = null where id = pg_temp.id('ff'); update public.booking_timeline set on_day = current_date - 3, reason = 'TEST cleared' where ff_shipment_id = pg_temp.id('ff');
update public.ff_shipments set line_booking_no = 'TESTBKG9' where id = pg_temp.id('ff');
select pg_temp.eq('cleared first, typed days later: still one change', (select string_agg(was #>> '{}' || '>' || (now_is #>> '{}'), ',') from t_), 'TESTBKG1>TESTBKG9');
update public.ff_shipments set line_id = '00000000-0000-4000-8000-000000167002', line_name = 'TEST Line B' where id = pg_temp.id('ff');
select pg_temp.eq('the line, by name', (select was #>> '{}' || '>' || (now_is #>> '{}') from t_ where kind = 'line'), 'TEST Line A>TEST Line B');
update public.ff_shipments set pod_eta = current_date + 2, eta = current_date + 2 where id = pg_temp.id('ff');
select pg_temp.eq('earlier is no delay', (select count(*) from t_ where kind = 'delay')::int, 0);
update public.ff_shipments set pod_eta = current_date + 9, eta = current_date + 9 where id = pg_temp.id('ff');
update public.ff_shipments set pol_etd = current_date - 7, etd = current_date - 7, pod_eta = current_date + 12, eta = current_date + 12 where id = pg_temp.id('ff');
select pg_temp.eq('a delay counts from the first date of the day', (select string_agg(days::text, ',') from t_ where kind = 'delay'), '10');
update public.bookings set shipping_line = 'TEST Line B' where id = pg_temp.id('nv');
select pg_temp.eq('a Kinetic NVOCC booking too', (select was #>> '{}' || '>' || (now_is #>> '{}') from public.booking_timeline where booking_id = pg_temp.id('nv') and kind = 'line'), 'TEST Line A>TEST Line B');

select set_config('t.d', (select id::text from t_ where kind = 'delay'), true), set_config('t.l', (select id::text from t_ where kind = 'line'), true), set_config('t.b', (select id::text from t_ where kind = 'booking_no'), true), set_config('t.f', pg_temp.id('ff')::text, true), set_config('t.v', pg_temp.id('nv')::text, true);
select pg_temp.be('chi', 'rks');
select pg_temp.eq('staff see the changes', jsonb_array_length(public.timeline_changes(current_setting('t.f')::uuid, null)), 3);
select pg_temp.no('select public.booking_timeline(current_setting(''t.f'')::uuid, null)', 'for Admins');
select pg_temp.no('select * from public.booking_timeline', 'permission denied');
select pg_temp.no('select public.timeline_reason(current_setting(''t.d'')::uuid, '' '')', 'Type the reason');
select public.timeline_reason(current_setting('t.d')::uuid, '  Rolled by the   line ');
select pg_temp.eq('the reason is kept, tidy, with the name', (select concat_ws('|', x ->> 'reason', x ->> 'reason_by' is not null) from jsonb_array_elements(public.timeline_changes(current_setting('t.f')::uuid, null)) x where x ->> 'kind' = 'delay'), 'Rolled by the line|t');
select pg_temp.no('select public.timeline_add(current_setting(''t.f'')::uuid, null, ''note'', current_date + 1, ''TEST'')', 'after today');
select pg_temp.no('select public.timeline_add(current_setting(''t.f'')::uuid, null, ''note'', current_date, '''')', 'Type what happened');
select pg_temp.no('select public.timeline_add(current_setting(''t.f'')::uuid, null, ''delay'', current_date, ''TEST x'')', 'Choose what to add');
select public.timeline_add(current_setting('t.f')::uuid, null, 'confirmed', current_date - 29, null); select public.timeline_add(current_setting('t.f')::uuid, null, 'confirmed', current_date - 28, null);
select public.timeline_add(current_setting('t.f')::uuid, null, 'note', current_date - 1, 'TEST customer asked for two more boxes');
select pg_temp.eq('confirmed once, corrected', (select string_agg(x ->> 'on', ',') from jsonb_array_elements(public.timeline_changes(current_setting('t.f')::uuid, null)) x where x ->> 'kind' = 'confirmed'), (current_date - 28)::text);
select pg_temp.no('select public.timeline_remove(current_setting(''t.l'')::uuid)', 'stays on the timeline');
select pg_temp.no('select public.timeline_changes(current_setting(''t.v'')::uuid, null)', 'do not have access'); select pg_temp.no('select public.timeline_changes(null, current_setting(''t.v'')::uuid)', 'do not have access');
select pg_temp.no('select public.timeline_changes(null, null)', 'Not allowed');
select pg_temp.be('dha', 'rks'); select pg_temp.no('select public.timeline_reason(current_setting(''t.d'')::uuid, ''TEST other words'')', 'Ask them or an Admin');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no('select public.timeline_reason(current_setting(''t.l'')::uuid, ''TEST'')', 'not there any more');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select public.booking_timeline(current_setting(''t.f'')::uuid, null)', 'for Admins');
select pg_temp.be('capt', 'rks');
select pg_temp.eq('the steps of the booking', (select string_agg(x ->> 'k', ',' order by x ->> 'on') from jsonb_array_elements(public.booking_timeline(current_setting('t.f')::uuid, null) -> 'steps') x where x ->> 'k' in ('sent', 'given', 'sailed', 'closed', 'cancelled')), 'sent,given,sailed');
select pg_temp.eq('and its entries', jsonb_array_length(public.booking_timeline(current_setting('t.f')::uuid, null) -> 'entries'), 5);
select pg_temp.be('seema', 'kinetic'); select pg_temp.eq('Kinetic NVOCC', jsonb_array_length(public.booking_timeline(null, current_setting('t.v')::uuid) -> 'entries'), 1);
select public.timeline_reason((public.booking_timeline(null, current_setting('t.v')::uuid) #>> '{entries,0,id}')::uuid, 'TEST space');
select pg_temp.back();
set local session_replication_role = replica; update public.booking_timeline set reason = null where id = current_setting('t.d')::uuid;
insert into public.ff_rollovers (tenant_id, ff_shipment_id, at_where, new_vessel, new_eta, reason_group, reason, comment) values (pg_temp.co('rks'), pg_temp.id('ff'), 'POL', 'TEST VESSEL', current_date + 12, 'Line/Agent', 'space', null);
set local session_replication_role = origin;
select pg_temp.be('capt', 'rks');
select pg_temp.eq('a roll-over gives its own reason', (select x ->> 'reason' from jsonb_array_elements(public.booking_timeline(current_setting('t.f')::uuid, null) -> 'entries') x where x ->> 'kind' = 'delay'), 'no space');
select pg_temp.back();
rollback;
