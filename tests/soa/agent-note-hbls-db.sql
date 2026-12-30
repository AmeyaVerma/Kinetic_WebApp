-- kr/089, SQL 4046: a debit note to an agent takes only that agent's own House BLs, with their containers. Needs a copy with 4043, 4046, 4047 and 4048 (no LUT number is needed). Everything is rolled back.
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
create or replace function pg_temp.be(u uuid, t uuid) returns text language plpgsql as $$ begin
 reset role; update public.profiles set active_tenant_id=t where id=u; perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text, false); perform set_config('app.auth_tenant_c','',false); return '--'; end $$;
create or replace function pg_temp.no(q text, want text) returns text language plpgsql as $$ begin execute q; return 'BAD, went through: '||left(q,90); exception when others then return case when sqlerrm ~* want then 'ok refused: ' else 'BAD other: ' end || sqlerrm; end $$;
create or replace function pg_temp.eq(n text, a anyelement, b anyelement) returns text language sql as $$ select case when a is not distinct from b then 'ok ' else 'BAD ' end || n || ': ' || coalesce(a::text,'null') || case when a is distinct from b then ' want '||coalesce(b::text,'null') else '' end $$;
begin;
set local session_replication_role = replica;
insert into fx_rates (tenant_id, currency, rate_date, rate_inr) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'USD', (now() at time zone 'Asia/Kolkata')::date, 90) on conflict do nothing;
update company_settings set lut_number = null where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
update agents set country = coalesce(nullif(country, ''), 'Turkey') where id = '648066df-bbea-4557-95bd-d05323ac4f01';
set local session_replication_role = origin;
\set sid '''594349ec-eea9-40e1-82c9-3cf75ec36ac2'''
\set see '''75e73303-a118-4169-a636-e74549d5e03e'''
\set sud '''be7d3715-3883-4584-82d2-323e96d64cc8'''
\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kl '''346b813c-572d-487a-ba55-e800f04753fd'''
\set ra '''648066df-bbea-4557-95bd-d05323ac4f01'''
\set ka '''54e2d9d3-72d9-4562-b29a-cf03f83f9869'''
\set m '''2026-12-01'''
create or replace function pg_temp.note(ag text, b jsonb, l jsonb, k text default 'freight') returns jsonb language sql as $$ select agent_debit_note_make(jsonb_build_object('kind',k,'agent_id',ag,'month','2026-12-01','bls',b,'lines',l)) $$;
select pg_temp.be(:sid,:rks);
create temp table mine as select (x->>'id') id, x from jsonb_array_elements(agent_debit_note_bls('freight',:ra)) x;
create temp table oth as select id::text from _agent_note_bls(:rks,'freight','7d4d6229-88ea-4b46-8a3a-2d3b0cb999c6');
select pg_temp.eq('own HBLs',(select count(*) from mine where x->>'hbl' is not null)::int,15), pg_temp.eq('line booking no. as on the booking',(select count(*) from mine m join ff_shipments s on s.id::text=m.id where m.x->>'line_no' is distinct from coalesce(trim(s.line_booking_no),''))::int,0), pg_temp.eq('none of another agent',(select count(*) from mine where id in (select id from oth))::int,0), pg_temp.eq('none on a booking of somebody else',(select count(*) from mine m join ff_shipments s on s.id::text=m.id where s.agent_ref is distinct from :ra)::int,0);
create temp table pend as select id from mine where x->>'hbl' is null; delete from mine where x->>'hbl' is null;
grant select on mine,oth to authenticated;
select pg_temp.no($$select pg_temp.note('648066df-bbea-4557-95bd-d05323ac4f01',(select jsonb_agg(id) from (select id from oth limit 1) q),'[{"what":"x","amount":1}]')$$,'not a booking of this agent');
select pg_temp.no($$select pg_temp.note('648066df-bbea-4557-95bd-d05323ac4f01','["rubbish"]','[{"what":"x","amount":1}]')$$,'not a booking of this agent');
create temp table n as select pg_temp.note(:ra,(select jsonb_agg(id) from (select id from mine order by id limit 3) q),(select jsonb_build_array(jsonb_build_object('what','Detention','amount',300,'bl',min(id)),jsonb_build_object('what','Telex','amount',50)) from mine)) j;
create temp table d as select * from agent_debit_notes where id=(select (j->>'id')::uuid from n);
select pg_temp.eq('three kept',(select jsonb_array_length(bls) from d),3), pg_temp.eq('boxes as on the bookings',(select sum((b->>'n')::int) from d,jsonb_array_elements(bls) b)::int,(select count(*) from ff_containers where ff_shipment_id::text in (select id from mine order by id limit 3))::int),
 pg_temp.eq('line 1 names its HBL',(select lines->0->>'bl' from d),(select x->>'hbl' from mine order by id limit 1)), pg_temp.eq('line 2 is for all',(select lines->1->>'bl' from d),null::text), pg_temp.eq('no single booking on the SOA line',(select ff_shipment_id from soa_agent_extras where debit_note_id=(select id from d)),null::uuid);
select pg_temp.eq('SOA line: booking no. of the line, HBL and containers only',(select narration from soa_agent_extras where debit_note_id=(select id from d)),(select 'Debit note '||invoice_no||': Detention, Telex ('||(select string_agg(b->>'line_no'||'-'||(b->>'hbl')||'-'||(b->>'n')||'x20',', ') from jsonb_array_elements(bls) b)||')' from d));
select pg_temp.eq('mixed sizes',_agent_note_label('BK1','R','H1','3 x 20GP + 1 x 40HC + 2 x 40RF'),'BK1-H1-3x20+3x40'), pg_temp.eq('our own line',_agent_note_label(null,'KL1','H1',null),'KL1-H1-containers pending');
select agent_debit_note_cancel((select id from d),'TEST, frees its shipments (4050)');
create temp table o as select pg_temp.note(:ra,(select jsonb_build_array(min(id)) from mine),'[{"what":"One","amount":5}]') j;
select pg_temp.eq('one HBL: the SOA line has its booking',(select ff_shipment_id::text from soa_agent_extras where debit_note_id=(select (j->>'id')::uuid from o)),(select min(id) from mine)), pg_temp.eq('and the line its HBL',(select lines->0->>'bl' from agent_debit_notes where id=(select (j->>'id')::uuid from o)),(select x->>'hbl' from mine order by id limit 1));
select pg_temp.no($$select pg_temp.note('648066df-bbea-4557-95bd-d05323ac4f01','[]','[{"what":"None","amount":5}]')$$,'Choose the shipments');
update ff_shipments set hbl_no = null, line_booking_no = null where id::text = (select max(id) from mine);
create temp table pn as select pg_temp.note(:ra,(select jsonb_build_array(max(id)) from mine),'[{"what":"Pending","amount":5}]') j;
select pg_temp.eq('an HBL not there yet is said on the SOA line',(select narration ~ '\(Booking no. pending-HBL pending-[0-9]+x20\)$' from soa_agent_extras where debit_note_id=(select (j->>'id')::uuid from pn)),true);
select pg_temp.be(:sud,:rks); set local role authenticated; select pg_temp.no($$select agent_debit_note_bls('freight','648066df-bbea-4557-95bd-d05323ac4f01')$$,'Admins only'), pg_temp.no($$select * from _agent_note_bls('1aca8f16-a17c-4a99-96a9-a67302d0a430','freight','648066df-bbea-4557-95bd-d05323ac4f01')$$,'permission denied'); reset role;
rollback;
