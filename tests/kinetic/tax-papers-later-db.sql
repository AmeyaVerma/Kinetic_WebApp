-- a booking named in kl_tax_papers_later gets its Tax Invoice before its papers; the others do not, and the booking still says what is missing. Rolls back.
begin;
\ir ../payments/people.sql
create temp table t_ as select b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.direction = 'Import' and b.module = 'nvocc'
  and jsonb_array_length(public._kl_docs_missing(b.id, null) -> 'docs') > 0 order by b.id limit 2;
grant select on t_ to authenticated;
delete from public.kl_tax_papers_later;
insert into public.kl_tax_papers_later (booking_id, allowed_by, reason) select min(id::text)::uuid, '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'TEST' from t_;
select pg_temp.be('sud', 'kinetic');
select pg_temp.eq('allowed: nothing missing', jsonb_array_length(public.kl_docs_missing((select min(id::text)::uuid from t_)) -> 'missing')::text, '0');
select pg_temp.yes('another booking: papers still asked', jsonb_array_length(public.kl_docs_missing((select max(id::text)::uuid from t_)) -> 'missing') > 0);
select pg_temp.no('select * from public.kl_tax_papers_later', 'permission denied');
select pg_temp.back();
select pg_temp.yes('the booking itself still says what is missing', jsonb_array_length(public._kl_docs_missing((select min(id::text)::uuid from t_), null) -> 'docs') > 0);
rollback;
