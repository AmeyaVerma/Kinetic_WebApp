-- D8 (3670): the PDF of an issued Kinetic invoice is kept once; a draft keeps none; Fedrex none.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' order by created_at desc limit 1;
select pg_temp.inv('T', 'kinetic', pg_temp.id('b'), null, 1000, p_kind => 'Tax Invoice'), pg_temp.inv('CN', 'kinetic', pg_temp.id('b'), null, 100, p_kind => 'Credit Note'), pg_temp.inv('P', 'kinetic', pg_temp.id('b'), null, 1000), pg_temp.inv('F', 'fedrex', null, null, 1000, p_kind => 'Tax Invoice');
grant usage on schema storage to authenticated; grant select, insert on storage.objects to authenticated; alter table storage.objects enable row level security;
create or replace function pg_temp.keepit(n text, f text, c text default 'kinetic') returns text language plpgsql as $$ declare p text := pg_temp.co(c) || '/' || pg_temp.id(n) || '/' || f; begin
  insert into storage.objects (bucket_id, name) values ('issued-invoices', p); return public.issued_invoice_keep(pg_temp.id(n), p, '{"title":"x"}'); end $$;
select pg_temp.be('sud');
select pg_temp.yes('kept', pg_temp.keepit('T', '1.pdf') like '%/1.pdf'); select pg_temp.yes('a note too', pg_temp.keepit('CN', '1.pdf') like '%/1.pdf');
select pg_temp.no('select pg_temp.keepit(''T'', ''2.pdf'')', 'row-level security');
select pg_temp.yes('the first one stands', public.issued_invoice_keep(pg_temp.id('T'), 'x', '{}') like '%/1.pdf');
select pg_temp.no('select pg_temp.keepit(''P'', ''1.pdf'')', 'row-level security');
select pg_temp.be('dha'); select pg_temp.no('select pg_temp.keepit(''T'', ''3.pdf'')', 'row-level security');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select pg_temp.keepit(''F'', ''1.pdf'', ''fedrex'')', 'row-level security');
rollback;
