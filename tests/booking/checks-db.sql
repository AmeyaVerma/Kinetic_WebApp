-- SQL 4040 against a copy that already has it: every rule tried, everything rolled back.
-- psql -d <copy> -v ON_ERROR_STOP=1 -v staff=<user id> -v admin=<Admin's user id> -v kl=<Kinetic id> -v rks=<RKS id> -f tests/booking/checks-db.sql
begin;
create temp table result (name text, ok boolean, said text);
create function pg_temp.tried(p_name text, p_sql text, p_want text) returns void language plpgsql as $$
declare v text := 'saved';
begin
  begin execute p_sql; exception when others then v := sqlerrm; end;
  insert into result values (p_name, v ~ p_want, v);
end $$;
create function pg_temp.act_as(p uuid, t uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'app_metadata', json_build_object('tenant_id', t))::text, true), set_config('request.headers', json_build_object('x-tenant-id', t)::text, true), set_config('app.auth_tenant_c', '', true) $$;
create temp table nv as select id, public.booking_money_made(id, null) as money from public.bookings where tenant_id = :'kl' and module = 'nvocc' and etd = '2026-11-26' and packages is distinct from 7 order by booking_ref limit 1;
create temp table nv0 as select id from public.bookings where tenant_id = :'kl' and module = 'nvocc' and not public.booking_money_made(id, null) and etd is not null order by booking_ref desc limit 1;
create temp table ff1 as select id from public.ff_shipments where tenant_id = :'rks' and closed_at is null and deleted_at is null and public.booking_money_made(null, id) and pol_etd is not null order by ref desc limit 1;
create temp table ff0 as select id from public.ff_shipments where tenant_id = :'rks' and closed_at is null and deleted_at is null and not public.booking_money_made(null, id) and pol_etd is not null order by ref desc limit 1;
select pg_temp.act_as(:'staff', :'kl');
select pg_temp.tried('NVOCC: customer after the invoice, no reason', 'update public.bookings set booking_party_name = ''TEST-OTHER'' where id = (select id from nv)', 'needs a reason');
select pg_temp.tried('NVOCC: port after the invoice, no reason', 'update public.bookings set pol = ''TEST-PORT'' where id = (select id from nv)', 'needs a reason');
select pg_temp.tried('NVOCC: with a reason', 'update public.bookings set booking_party_name = ''TEST-OTHER'', edit_reason = ''TEST-reason'' where id = (select id from nv)', '^saved$');
select pg_temp.tried('NVOCC: the same reason again', 'update public.bookings set booking_party_name = ''TEST-OTHER 2'', edit_reason = ''TEST-reason'' where id = (select id from nv)', 'needs a reason');
select pg_temp.tried('NVOCC: another field needs none', 'update public.bookings set commodity = ''TEST TILES'' where id = (select id from nv)', '^saved$|customer_ref_no');
select pg_temp.tried('NVOCC: customer before any invoice', 'update public.bookings set booking_party_name = ''TEST-OTHER'' where id = (select id from nv0)', '^saved$');
select pg_temp.tried('NVOCC: minus packages', 'update public.bookings set packages = -5 where id = (select id from nv0)', 'Packages must');
select pg_temp.tried('NVOCC: normal packages', 'update public.bookings set packages = 500 where id = (select id from nv0)', '^saved$');
select pg_temp.tried('NVOCC: minus measurement', 'update public.bookings set measurement_m3 = -4 where id = (select id from nv0)', 'measurement');
select pg_temp.tried('NVOCC: IGM two years back', 'update public.bookings set igm_date = (etd - interval ''2 years'')::date where id = (select id from nv0)', 'long before|years away');
select pg_temp.tried('NVOCC: IGM three weeks before the sailing', 'update public.bookings set igm_date = (etd - interval ''21 days'')::date where id = (select id from nv0)', '^saved$');
select pg_temp.tried('NVOCC: arrived before the sailing', 'update public.bookings set arrival_date = (etd - interval ''5 days'')::date where id = (select id from nv0)', 'before the vessel sailed');
select pg_temp.tried('NVOCC: ETA a year out', 'update public.bookings set eta = etd + interval ''300 days'' where id = (select id from nv0)', 'Check the year');
select pg_temp.act_as(:'staff', :'rks');
select pg_temp.tried('Freight: customer after an approved proforma or invoice', 'update public.ff_shipments set customer_name = ''TEST-OTHER'', booking_party_id = null where id = (select id from ff1)', 'needs a reason');
select pg_temp.tried('Freight: with a reason, it goes to the history', 'update public.ff_shipments set customer_name = ''TEST-OTHER'', booking_party_id = null, edit_reason = ''TEST-reason'' where id = (select id from ff1)', '^saved$');
select pg_temp.tried('Freight: minus packages', 'update public.ff_shipments set packages = ''-5'' where id = (select id from ff0)', 'Packages must');
select pg_temp.tried('Freight: packages in words', 'update public.ff_shipments set packages = ''500 cartons'' where id = (select id from ff0)', '^saved$');
select pg_temp.tried('Freight: POD ETA a year out', 'update public.ff_shipments set pod_eta = pol_etd + interval ''300 days'', voyage_id = null where id = (select id from ff0)', 'Check the year');
select pg_temp.tried('Voyage: POD ETA a year out', 'update public.vessel_voyages set pod_eta = pol_etd + 300 where id = (select id from public.vessel_voyages where pol_etd is not null and not coalesce(locked, false) limit 1)', 'Check the year|locked');
-- an Admin joining a new master entry with an existing one in Approvals has no box for a reason: a proforma alone does not stop it
reset role;
select set_config('request.jwt.claims', '', true);
create temp table ffp as select id from public.ff_shipments s where tenant_id = :'rks' and closed_at is null and deleted_at is null and public.booking_money_made(null, id)
  and not exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.deleted_at is null and i.doc_kind <> 'Proforma' and coalesce(i.status, '') not in ('Cancelled', 'Void')) order by ref desc limit 1;
create temp table ln as select gen_random_uuid() as id, gen_random_uuid() as appr;
insert into public.lines (id, tenant_id, name) select id, :'rks', 'TEST-LINE' from ln;
insert into public.lines (id, tenant_id, name) select appr, :'rks', 'TEST-LINE KEPT' from ln;
update public.ff_shipments set line_id = (select id from ln), line_name = 'TEST-LINE' where id = (select id from ffp);
insert into public.approvals (id, tenant_id, entity_type, entity_id, summary, requested_by, payload) select appr, :'rks', 'master_addition', id::text, 'TEST', 'TEST', jsonb_build_object('table', 'lines', 'id', id) from ln;
update public.profiles set active_tenant_id = :'rks' where id = :'admin';
select pg_temp.act_as(:'admin', :'rks');
select pg_temp.tried('Freight: a new line joined with the right one in Approvals while a proforma is approved', 'select public.merge_master_addition((select appr from ln), (select appr from ln), ''TEST'')', '^saved$');
insert into result select 'Freight: the right line stands on the booking', line_name = 'TEST-LINE KEPT', line_name from public.ff_shipments where id = (select id from ffp);
insert into result select 'Staff cannot ask what was billed', not has_function_privilege('authenticated', 'public.booking_money_made(uuid,uuid)', 'execute'), 'rights';
insert into result select 'A visitor cannot read box matches', not has_function_privilege('anon', 'public.nvocc_boxes_on(uuid)', 'execute'), 'rights';
select case when ok then 'PASS ' else 'FAIL ' end || name || case when ok then '' else ': ' || said end from result;
select case when bool_and(ok) and count(*) = 23 then 'checks-db ok' else 'checks-db FAILED' end from result;
rollback;
