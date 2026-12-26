-- D1 (3660, 3661): no second copy, the NVOCC cost types, one bill over several bookings
begin;
\ir people.sql
select pg_temp.back();
-- three NVOCC bookings with containers and one freight job, whatever the copy holds
insert into k_ select 'b' || row_number() over (order by x.booking_ref), x.id, x.booking_ref from (select b.id, b.booking_ref from public.bookings b join public.booking_containers bc on bc.booking_id = b.id and coalesce(bc.release_reason, '') = ''
  where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) group by b.id having count(*) between 2 and 7 order by b.booking_ref limit 3) x;
insert into k_ select 'f', id, ref from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and deleted_at is null order by created_at desc limit 1;
create or replace function pg_temp.p(n text) returns text language sql as $$ select pg_temp.file(pg_temp.co('kinetic') || '/purchase-bills/t/' || n || '.pdf', split_part(n, '-', 1)) $$;

select pg_temp.be('sud');
-- types
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''local'', %L, ''a.pdf'')', pg_temp.id('b1'), pg_temp.p('t1')), 'slot, terminal, haulage');
select pg_temp.keep('slot', public.kl_line_invoice_add(pg_temp.id('b1'), 'slot', pg_temp.p('s1'), 'slot.pdf', null, 'SL-10001'));
select pg_temp.keep('haul', public.kl_line_invoice_add(pg_temp.id('b1'), 'haulage', pg_temp.p('h1'), 'haul.pdf', 'Sample Hauliers', 'H-20001'));
select pg_temp.keep('haul2', public.kl_line_invoice_add(pg_temp.id('b1'), 'haulage', pg_temp.p('h2'), 'haul2.pdf', 'Sample Hauliers', 'H-20002'));
select pg_temp.eq('two haulage bills stand', (select count(*)::int from jsonb_array_elements(public.purchase_docs_list(null, pg_temp.id('b1')) -> 'docs') d where d ->> 'kind' = 'haulage'), 2);
-- second copies, NVOCC
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''haulage'', %L, ''other name.pdf'', ''Sample Hauliers'', ''h 20001'')', pg_temp.id('b1'), pg_temp.p('h3')), 'uploaded by');
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''depot'', %L, ''nothing like it.pdf'', ''Somebody'', ''X-9'')', pg_temp.id('b1'), pg_temp.p('h1-again')), 'This file is already on the booking');
select pg_temp.no(format('select public.purchase_doc_add(null, null, %L, %L, ''x.pdf'', ''Sample Hauliers'', ''H-20001'')', pg_temp.id('b1'), pg_temp.p('h4')), 'It was not added again');
select pg_temp.keep('blank', public.kl_line_invoice_add(pg_temp.id('b1'), 'other', pg_temp.p('n1'), 'scan.pdf', 'Sample Hauliers'));
select pg_temp.no(format('select public.purchase_doc_details_set(%L, ''{"no":"H-20001","vendor":"Sample Hauliers"}'', true)', pg_temp.id('blank')), 'It was not added again');
-- second copy, freight
select pg_temp.keep('ffd', public.line_invoice_add(pg_temp.id('f'), 'local', pg_temp.p('l1'), 'local.pdf', 1000, 'application/pdf', 'Sample Line', 'LL-300001'));
select pg_temp.no(format('select public.line_invoice_add(%L, ''local'', %L, ''local again.pdf'', 999, ''application/pdf'', ''Sample Line'', ''LL300001'')', pg_temp.id('f'), pg_temp.p('l2')), 'It was not added again');
select pg_temp.no(format('select public.line_invoice_add(%L, ''local'', %L, ''renamed.pdf'', 1000, ''application/pdf'', ''Sample Line'', null)', pg_temp.id('f'), pg_temp.p('l1-b')), 'This file is already on the booking');
-- the type can be corrected, never to a freight word
select pg_temp.eq('type corrected', public.purchase_doc_set_kind(pg_temp.id('blank'), 'depot'), 'Kept as depot invoice.');
select pg_temp.no(format('select public.purchase_doc_set_kind(%L, ''freight'')', pg_temp.id('blank')), 'slot, terminal, haulage');
-- the Lifecycle's "+ Others"
select pg_temp.keep('step', public.ff_invoice_step_add(jsonb_build_object('booking', pg_temp.id('b2'), 'side', 'purchase', 'party', 'other', 'party_name', 'Sample Terminal', 'buy_kind', 'terminal', 'path', pg_temp.p('tt1'), 'file_name', 'thc.pdf', 'vendor_no', 'T-1')));
select pg_temp.eq('the step says what it is', (select r ->> 'title' from jsonb_array_elements(public.kl_invoice_steps_list(pg_temp.id('b2')) -> 'rows') r where r ->> 'id' = pg_temp.id('step')::text), 'Terminal invoice');
select pg_temp.yes('sales yet to be made counts it', (select bool_or((r ->> 'other')::int >= 1) from jsonb_array_elements(public.sales_yet_to_make()) r where r ->> 'ref' = (select v from k_ where name = 'b2')));

-- one haulage bill for two bookings
select pg_temp.keep('p', public.kl_port_invoice_save(jsonb_build_object('vendor', 'Sample Hauliers', 'invoice_no', 'H-777', 'inv_date', (now() at time zone 'Asia/Kolkata')::date, 'taxable', '1000', 'gst', '180', 'split_method', 'equal', 'cost_type', 'haulage', 'path', pg_temp.p('hh1'), 'file_name', 'h777.pdf',
  'lines', (select jsonb_agg(jsonb_build_object('container_no', x.c, 'size', x.s, 'charge', 'Haulage', 'amount', '500', 'booking_id', x.b)) from (
     (select container_no c, size s, pg_temp.id('b2') b from public.kl_booking_boxes((select v from k_ where name = 'b2')) limit 1) union all (select container_no, size, pg_temp.id('b3') from public.kl_booking_boxes((select v from k_ where name = 'b3')) limit 1)) x))));
select pg_temp.eq('split over two bookings', (select jsonb_array_length(public.kl_port_invoice_list(pg_temp.id('p')) -> 0 -> 'bookings')), 2);
select pg_temp.eq('what it is for', public.kl_port_invoice_list(pg_temp.id('p')) -> 0 ->> 'cost', 'haulage');
select pg_temp.eq('once in the purchases', (select count(*)::int from jsonb_array_elements(public.purchase_docs_list(null, null, null, true) -> 'docs') d where d ->> 'vendor_invoice_no' = 'H-777'), 1);
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''haulage'', %L, ''h777.pdf'', ''Sample Hauliers'', ''H-777'')', pg_temp.id('b2'), pg_temp.p('hh2')), 'already split over its bookings');
select pg_temp.no($q$select public.kl_port_invoice_save('{"vendor":"A","invoice_no":"123","inv_date":"2026-12-01","taxable":"1","split_method":"equal","cost_type":"buy","lines":[]}')$q$, 'what the invoice is for');
select pg_temp.no($q$select * from public.kl_booking_boxes('NO-SUCH')$q$, 'No open NVOCC booking');
-- staff see the vendor's own invoice, nothing typed as buy, slot cost or profit
select pg_temp.eq('no buy in the staff answer', (public.purchase_docs_list(null, pg_temp.id('b1')) #>> '{docs,0,buy_note}'), null);
select pg_temp.no('select * from public.kl_booking_slot_costs', 'permission denied') where not has_table_privilege('authenticated', 'public.kl_booking_slot_costs', 'select');
select pg_temp.eq('no slot cost row for staff', (select count(*)::int from public.kl_booking_slot_costs), 0) where has_table_privilege('authenticated', 'public.kl_booking_slot_costs', 'select');
select pg_temp.be('dha');
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''slot'', %L, ''z.pdf'')', pg_temp.id('b2'), pg_temp.p('zz')), 'cannot upload');

-- switched off: the old Kinetic answer is back
select pg_temp.back(); select pg_temp.switch('purchase_once', false); select pg_temp.be('sud');
select pg_temp.no(format('select public.kl_line_invoice_add(%L, ''slot'', %L, ''z.pdf'')', pg_temp.id('b2'), pg_temp.p('of1')), 'line freight or line local');
select pg_temp.yes('off: a second copy is taken as before', public.kl_line_invoice_add(pg_temp.id('b2'), 'local', pg_temp.p('of2'), 'q1234567.pdf', 'V', 'ZZ-1') is not null and public.kl_line_invoice_add(pg_temp.id('b2'), 'local', pg_temp.p('of3'), 'q1234567.pdf', 'V', 'ZZ-1') is not null);
rollback;
