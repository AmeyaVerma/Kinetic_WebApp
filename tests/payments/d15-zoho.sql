-- D15 (3679): Zoho for Kinetic is ready and off. Nothing without Kinetic's own Zoho rows; the NVOCC booking is named with them.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
select pg_temp.yes('the three stay off, the thirteen are on', (select count(*) filter (where value = 'true') = 13 and count(*) filter (where value <> 'true') = 3 from public.kl_settings where tenant_id = pg_temp.co('kinetic') and key in
  ('purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check', 'nv_freight_certificate', 'nv_icd_no_cfs', 'zoho_open_list')));
select pg_temp.inv('Z', 'kinetic', pg_temp.id('b'), null, 1180, p_kind => 'Tax Invoice'); 
set local session_replication_role = replica; update public.invoices set status = 'Paid', erp_ref = 'SAMPLE/Z1' where id = pg_temp.id('Z');
insert into public.invoice_items (tenant_id, item_code, name, active, zoho_item_id_kinetic) values (pg_temp.co('kinetic'), 'SMPL', 'SAMPLE HANDLING', true, 'K1'); set local session_replication_role = origin;
select pg_temp.be('capt'); select pg_temp.no('select * from public.zoho_open_but_paid()', 'do not have access');
select pg_temp.eq('no mark that an item is missing', to_jsonb(public.rks_no_zoho_item(array['NOTHING LIKE IT'], array[null::uuid])), '[]'::jsonb);
select pg_temp.back(); select pg_temp.switch('zoho_open_list', true); select pg_temp.be('capt');
select pg_temp.eq('switched on, no Zoho rows: nothing', (select count(*) from public.zoho_open_but_paid()), 0::bigint);
select pg_temp.back(); set local session_replication_role = replica;
insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, status, currency, exchange_rate, total, balance) values (pg_temp.co('kinetic'), 'invoice', 'ZS1', 'SAMPLE/Z1', 'overdue', 'INR', 1, 1180, 1180);
insert into public.zoho_items (tenant_id, zoho_item_id, name) values (pg_temp.co('kinetic'), 'K1', 'SAMPLE HANDLING'); set local session_replication_role = origin;
select pg_temp.eq('Kinetic''s own item number is the one used', (select name from public.invoice_items where id = public._zoho_item_by_name(pg_temp.co('kinetic'), 'SAMPLE HANDLING')), 'SAMPLE HANDLING'::text);
select pg_temp.be('capt'); select pg_temp.yes('the list names the NVOCC booking', (select booking_ref = (select v from k_ where name = 'b') from public.zoho_open_but_paid()));
rollback;
