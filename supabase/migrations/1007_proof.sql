-- Rolled-back proof for 1007 (run from supabase/migrations with psql). A made-up staff member and booking; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1007_kl_invoice_amounts.sql

-- proof only: a Kinetic staff member who may read NVOCC bookings and invoices, but has no kl.amounts.view tick
insert into auth.users (id, email, raw_user_meta_data) values ('22222222-2222-2222-2222-222222222222', 'staff@kl.test', '{"name": "Proof staff"}');
insert into public.profiles (id, name, email) values ('22222222-2222-2222-2222-222222222222', 'Proof staff', 'staff@kl.test') on conflict (id) do nothing;
update public.profiles set status = 'Active', role = 'staff', tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id = '22222222-2222-2222-2222-222222222222';
insert into public.memberships (user_id, tenant_id, role) values ('22222222-2222-2222-2222-222222222222', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '22222222-2222-2222-2222-222222222222', k, 'proof 1007'
  from unnest(array['kbookings.nvocc_list.view', 'acc.invoices.view']) k on conflict do nothing;

insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test)
values ('346b813c-572d-487a-ba55-e800f04753fd', '', 'nvocc', 'Export', 'Proof invoices', 1, false);
insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, currency, grand_total, erp_ref, zoho_invoice_id, zoho_status, zoho_invoice_number)
select tenant_id, 'KLINV', 'AR', 'Tax Invoice', 'Issued', id, 'INR', 350296, 'KLINV2627000005', 'z1', 'sent', 'INV-000412' from public.bookings where booking_party_name = 'Proof invoices';
insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, currency, grand_total, erp_ref)
select tenant_id, 'KLPF', 'AR', 'Proforma', 'Draft', id, 'INR', 350296, 'KLPF2627000003' from public.bookings where booking_party_name = 'Proof invoices';
insert into public.invoice_lines (invoice_id, line_no, particulars, qty, rate, currency, tenant_id)
select i.id, 1, 'Ocean freight', 2, 1850, 'USD', i.tenant_id from public.invoices i where i.erp_ref = 'KLINV2627000005';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '22222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true) as acting_as_kinetic_staff;
select 'staff reads NVOCC invoices (expect 0)' as check, count(*)::text as result from public.invoices where erp_ref like 'KL%2627%';
select 'staff reads their lines (expect 0)' as check, count(*)::text as result from public.invoice_lines where particulars = 'Ocean freight';
select 'staff status only (expect 2 rows, no amount column)' as check, string_agg(number || ' ' || doc_kind || ' ' || zoho_stage || ' paid=' || paid, '; ' order by created_at) as result
  from public.kl_invoice_status((select id from public.bookings where booking_party_name = 'Proof invoices'));
select 'status columns (expect no total)' as check, string_agg(a.attname, ', ') as result
  from pg_proc p, unnest(p.proargnames) a(attname) where p.proname = 'kl_invoice_status';

reset role;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_kinetic_admin;
set local role authenticated;
select 'admin reads them (expect 2 invoices, 1 line)' as check, (select count(*) from public.invoices where erp_ref like 'KL%2627%') || ' invoices, ' || (select count(*) from public.invoice_lines where particulars = 'Ocean freight') || ' line' as result;
reset role;

-- With the kl.amounts.view tick the staff member reads them too
insert into public.access_grants (tenant_id, user_id, key, granted_by)
values ('346b813c-572d-487a-ba55-e800f04753fd', '22222222-2222-2222-2222-222222222222', 'kl.amounts.view', 'proof 1007');
select set_config('request.jwt.claims', json_build_object('sub', '22222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true) as acting_as_kinetic_staff_with_tick;
set local role authenticated;
select 'staff with tick reads invoices (expect 2)' as check, count(*)::text as result from public.invoices where erp_ref like 'KL%2627%';
reset role;

rollback;
