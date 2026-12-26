-- Customer summary rows with NVOCC (3653) and Enquiries for Admins only (B12) at Kinetic, on a LOCAL copy; rolled back.
\ir money-db/head.sql
select pg_temp.sw('customer_summary_nvocc', false);
\echo == off: nothing, for anyone
select pg_temp.me(w), pg_temp.is(w || ' gets no row', (select count(*)::text from kl_customer_summary_rows()), '0') from unnest(array['sid', 'sud']) w;
\echo == on
select pg_temp.sw('customer_summary_nvocc', true); select pg_temp.me('sud');
select pg_temp.is('both NVOCC bookings with their containers and TEU', (select string_agg(concat_ws(' ', ref, direction, containers, trim_scale(teu)), ', ' order by ref) from kl_customer_summary_rows() where ref like 'TM-%'), 'TM-M1 Import 1 2, TM-X1 Export 2 2');
select pg_temp.is('freight stays in its own list', (select count(*)::text from kl_customer_summary_rows() where ref like 'TM-F%'), '0');
select pg_temp.is('no amount in it', (select count(*)::text from information_schema.parameters p join information_schema.routines r on r.specific_name = p.specific_name where r.routine_name = 'kl_customer_summary_rows' and p.parameter_name ~ 'amount|sell|buy|cost|profit|inr|usd'), '0');
select pg_temp.pg(); set local session_replication_role = replica; update bookings set cancelled = true where booking_ref = 'TM-X1'; set local session_replication_role = origin; select pg_temp.me('sid');
select pg_temp.is('a cancelled booking is left out', (select string_agg(ref, ',') from kl_customer_summary_rows() where ref like 'TM-%'), 'TM-M1');
select pg_temp.rks('sid'); select pg_temp.is('RKS: no NVOCC rows', (select count(*)::text from kl_customer_summary_rows()), '0');
\echo == enquiries: a rate per type, the next call, and Admins only
select pg_temp.me('sid');
insert into enquiries (tenant_id, enquiry_date, customer_name, pol, pod, containers, quoted_currency, next_call_on, valid_till) values ('346b813c-572d-487a-ba55-e800f04753fd', '2026-12-20', 'Sample Traders', 'Nhava Sheva', 'Jebel Ali', '[{"type":"20GP","n":2,"rate":500,"free":14},{"type":"40HC","n":1,"rate":800}]', 'USD', current_date, '2026-12-31');
select pg_temp.is('kept as typed', (select containers -> 0 ->> 'free' || ' ' || (next_call_on = current_date)::text from enquiries where customer_name = 'Sample Traders'), '14 true');
update enquiries set status = 'Won', nvocc_booking_id = pg_temp.g('m1') where customer_name = 'Sample Traders';
select pg_temp.is('linked to its NVOCC booking, no call left', (select (nvocc_booking_id = pg_temp.g('m1'))::text || ' ' || (next_call_on is null)::text from enquiries where customer_name = 'Sample Traders'), 'true true');
select pg_temp.me(w), pg_temp.is(w || ' sees no enquiry', (select count(*)::text from enquiries), '0') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.me('sud'); select pg_temp.t('sud', 'adding an enquiry', $$insert into enquiries (tenant_id, enquiry_date, customer_name, containers) values ('346b813c-572d-487a-ba55-e800f04753fd', '2026-12-20', 'X', '[]')$$, 'row-level security');
rollback;
