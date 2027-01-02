-- SQL 4087 (kr/162): staff record enquiries and their result; only an Admin deletes; the database writes who decided. Rolled back.
begin;
\ir ../payments/people.sql
create function pg_temp.add(p_name text, p_status text default 'Open', p_reason text default null, p_wanted numeric default null) returns uuid language sql as $$
  insert into public.enquiries (tenant_id, enquiry_date, customer_name, containers, pol, pod, status, loss_reason, wanted_rate, quoted_rate, quoted_currency, decided_by_name, created_by_name)
  values (public.auth_tenant_id(), current_date, p_name, '[{"type":"20GP","n":3,"rate":940}]', 'Izmir', 'ICD Tumb', p_status, p_reason, p_wanted, 940, 'USD', 'Somebody else', 'Somebody else') returning id $$;
create temp table e_ (k text primary key, id uuid); grant all on e_ to authenticated;

select pg_temp.be('chi', 'rks');
insert into e_ select 'a', pg_temp.add('TEST-Lost One');
select pg_temp.eq('staff add one, the name is theirs', (select status || ' ' || created_by_name from public.enquiries where id = (select id from e_ where k = 'a')), (select 'Open ' || name from public.profiles where id = auth.uid()));
update public.enquiries set status = 'Lost', loss_reason = 'transit_time', decided_by_name = 'Somebody else' where id = (select id from e_ where k = 'a');
select pg_temp.eq('staff record the result and the reason', (select status || ' ' || loss_reason || ' ' || decided_by_name from public.enquiries where id = (select id from e_ where k = 'a')), (select 'Lost transit_time ' || name from public.profiles where id = auth.uid()));
select pg_temp.no($$select pg_temp.add('TEST-Lost Two', 'Lost')$$, 'enquiries_lost_has_reason');
select pg_temp.no($$select pg_temp.add('TEST-Lost Two', 'Lost', 'rate')$$, 'enquiries_rate_reason_has_rate');
select pg_temp.no($$select pg_temp.add('TEST-Lost Two', 'Lost', 'weather')$$, 'enquiries_loss_reason_check');
insert into e_ select 'b', pg_temp.add('TEST-Lost Two', 'Lost', 'rate', 890);
delete from public.enquiries where id = (select id from e_ where k = 'a');
select pg_temp.eq('staff cannot delete one', (select count(*) from public.enquiries where id = (select id from e_ where k = 'a')), 1::bigint);
select pg_temp.no('select public.customer_figures(current_date)', 'for Admins');

select pg_temp.be('capt', 'rks');
update public.enquiries set loss_note = 'TEST' where id = (select id from e_ where k = 'a');
select pg_temp.yes('a later note does not change who decided', (select decided_by_name from public.enquiries where id = (select id from e_ where k = 'a')) <> (select name from public.profiles where id = auth.uid()));
select pg_temp.eq('the page reads both', (select string_agg(x ->> 'reason' || ' ' || coalesce(x ->> 'wanted', '-'), ', ' order by x ->> 'reason') from jsonb_array_elements(public.customer_figures(current_date) -> 'enquiries') x where x ->> 'customer' like 'TEST-Lost%'), 'rate 890, transit_time -');

-- no list of bookings, no enquiries
select pg_temp.be('sud', 'rks');
select pg_temp.eq('without the list of bookings nothing is seen', (select count(*) from public.enquiries), 0::bigint);
select pg_temp.no($$select pg_temp.add('TEST-Lost Three')$$, 'row-level security');
-- company walls
select pg_temp.be('chi', 'kinetic');
select pg_temp.eq('Kinetic does not see the RKS ones', (select count(*) from public.enquiries where customer_name like 'TEST-Lost%'), 0::bigint);
select pg_temp.no($$insert into public.enquiries (tenant_id, customer_name, containers, status) values (pg_temp.co('rks'), 'TEST-Lost Four', '[]', 'Open')$$, 'row-level security');
insert into e_ select 'k', pg_temp.add('TEST-Lost Kinetic');
select pg_temp.back();
select id as rksb from public.ff_shipments where tenant_id = pg_temp.co('rks') limit 1 \gset
select pg_temp.be('chi', 'kinetic');
select pg_temp.no(format($$update public.enquiries set status = 'Won', booking_id = %L where customer_name = 'TEST-Lost Kinetic'$$, :'rksb'), 'not in this company');
select pg_temp.be('sid', 'kinetic');
delete from public.enquiries where id = (select id from e_ where k = 'k');
select pg_temp.eq('an Admin deletes one', (select count(*) from public.enquiries where id = (select id from e_ where k = 'k')), 0::bigint);
rollback;
