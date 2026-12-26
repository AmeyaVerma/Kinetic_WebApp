-- SQL 3320 to 3323 (protected booking fields, DO release rule, closing, date checks) on a bare local Postgres with stand-ins.   bash tests/booking/rules-db.sh
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated;
create table public.tenants (id uuid primary key, name text);
insert into public.tenants values ('00000000-0000-0000-0000-0000000000a1', 'RKS Test'), ('00000000-0000-0000-0000-0000000000b1', 'Kinetic');
create table public.profiles (id uuid primary key, name text, status text default 'Active');
insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'Admin'), ('00000000-0000-0000-0000-000000000002', 'Staff');
create function public.auth_tenant_id() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('t.ten', true), ''), '00000000-0000-0000-0000-0000000000a1')::uuid $$;
create function public.auth_role() returns text language sql stable as $$ select case auth.uid() when '00000000-0000-0000-0000-000000000001' then 'admin' when '00000000-0000-0000-0000-000000000002' then 'staff' end $$;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(public.auth_role() = 'admin', false) $$;
create function public.can(k text) returns boolean language sql stable as $$ select public.is_admin() or k = 'rb.rates.use' $$;
create function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select p = '00000000-0000-0000-0000-0000000000a1' $$;
create function public._rks_tenant(p uuid) returns boolean language sql stable as $$ select public.is_rks_tenant(p) $$;
create function public.ff_rules_tenant(p uuid) returns boolean language sql stable as $$ select true $$;
create function public.kyc_block_enforced(p uuid) returns boolean language sql stable as $$ select true $$;
create function public.rks_ist_date(p timestamptz) returns date language sql immutable as $$ select (p at time zone 'Asia/Kolkata')::date $$;
create function public._tds_letter_pending(a uuid, b uuid, c uuid) returns boolean language sql stable as $$ select false $$;
create table public.audit_log (tenant_id uuid, table_name text, record_id uuid, action text, new_data jsonb);
create function public.audit_event(a text, b text, c uuid, d jsonb) returns void language sql as $$ insert into public.audit_log (table_name, record_id, action, new_data) values (b, c, a, d) $$;
create table public.parties (id uuid primary key default gen_random_uuid(), tenant_id uuid, country text, party_type text);
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), ref text, booking_type text, parent_id uuid, created_at timestamptz default now(), deleted_at timestamptz,
  kyc_override_id uuid, closed_at timestamptz, closed_by text, reopen_until timestamptz, on_hold boolean default false, hold_reason text, hold_until date, hold_note text, cancelled_at timestamptz, cancelled_reason text,
  is_test boolean default false, reused_at timestamptz, workflow_status text, stage text default 'Booking', credit_hold boolean default false, paid boolean default false, client_invoiced boolean default false, do_issued boolean default false,
  sell_amount numeric default 0, quoted_sell numeric, remark text, number_of_containers text, pol_eta timestamptz, pol_etd timestamptz, pod_eta timestamptz, etd timestamptz, eta timestamptz, fpod_eta date, mbl_date date, hbl_date date, bl_date date, igm_date date,
  do_valid_upto date, dsr_on_board date, dsr_actual_arrival date, hbl_freight_terms text);
create table public.vessel_voyages (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), pol_eta date, pol_etd date, pod_eta date, igm_date date);
create table public.lifecycle_steps (id uuid primary key default gen_random_uuid(), code text, name text);
create table public.ff_lifecycle_ticks (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), ff_shipment_id uuid, step_id uuid, step_name text, done_on date, skipped boolean default false, ticked_by uuid, unticked_at timestamptz);
create function public._ff_tick_date(p_ff uuid, p_code text) returns date language sql stable as $$ select max(t.done_on) from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = p_ff and st.code = p_code and t.unticked_at is null and not t.skipped $$;
create table public.ff_containers (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), ff_shipment_id uuid, container_no text, picked_up_on date, discharged_on date, port_in_on date, port_out_on date, fpod_in_on date, fpod_out_on date,
  cfs_in_on date, cfs_out_on date, empty_dropoff_on date, empty_pickup_on date, stuffed_on date, gate_in_on date, sailed_on date, empty_return_on date);
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid default public.auth_tenant_id(), ff_shipment_id uuid, booking_id uuid, against_invoice_id uuid, type text default 'AR', doc_kind text, bill_type text, status text, zoho_status text,
  erp_ref text, invoice_no text, invoice_date date default current_date, grand_total numeric, total_inr numeric, got numeric default 0, made_in_erp boolean default true, locked_at timestamptz default now(), deleted_at timestamptz, zoho_invoice_id text,
  currency text default 'INR', party_name text, note_reason text, note_reason_note text, tax_invoice_by text, note_approved_by uuid);
create table public.memberships (user_id uuid, tenant_id uuid, role text);
create table public.notifications (tenant_id uuid, type text, link text, read_at timestamptz);
create function public.is_staff() returns boolean language sql stable as $$ select auth.uid() is not null $$;
create function public.can_read_invoices() returns boolean language sql stable as $$ select auth.uid() is not null $$;
create function public._is_test_user(p uuid) returns boolean language sql stable as $$ select false $$;
create function public.notify_user(a uuid, b uuid, c text, d text, e text, f text) returns void language sql as $$ select $$;
create table public.invoice_lines (invoice_id uuid, particulars text);
create function public._invoice_settled(p uuid) returns numeric language sql stable as $$ select got from public.invoices where id = p $$;
create function public._invoice_bill_type(p uuid) returns text language sql stable as $$ select bill_type from public.invoices where id = p $$;
create function public._note_adjust(p uuid) returns numeric language sql stable as $$ select coalesce(sum(case doc_kind when 'Debit Note' then grand_total else -grand_total end), 0) from public.invoices where against_invoice_id = p and locked_at is not null $$;
create function public.rks_close_blockers(p uuid) returns text[] language sql stable as $$ select case when exists (select 1 from public.ff_shipments where id = p and remark = 'blocked') then array['x'] else '{}'::text[] end $$;
grant select, insert, update on all tables in schema public to authenticated;
\i /dev/stdin
create function pg_temp.no(p_sql text, p_like text) returns text language plpgsql as $$ begin execute p_sql; return 'FAIL accepted: ' || p_sql; exception when others then return case when sqlerrm ilike p_like then 'PASS refused: ' || sqlerrm else 'FAIL ' || sqlerrm end; end $$;
create function pg_temp.ok(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'PASS ' || left(p_sql, 90); exception when others then return 'FAIL ' || sqlerrm || ' <- ' || p_sql; end $$;
create function pg_temp.is(p_got text, p_want text) returns text language sql as $$ select case when p_got is not distinct from p_want then 'PASS ' || coalesce(nullif(p_want, ''), '(nothing)') else 'FAIL got ' || coalesce(p_got, 'null') || ', wanted ' || p_want end $$;
insert into public.lifecycle_steps (code, name) values ('imp_discharged', 'Containers discharged at POD'), ('imp_cfs_out', 'CFS out'), ('imp_do_received', 'DO received'), ('imp_do_release_cha', 'DO release to CHA'), ('imp_pol_eta', 'POL ETA confirmed'), ('imp_stuffing', 'Stuffing done');
\set d '(current_date - 20)'
insert into public.ff_shipments (id, ref, booking_type, pol_etd, pod_eta, number_of_containers) values ('10000000-0000-0000-0000-000000000001', 'B1', 'Import', current_date - 20, current_date - 5, '2');
select set_config('t.uid', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
-- F10, F24, F11: a direct write by staff
select pg_temp.no(format('update public.ff_shipments set %s', x), y) from (values ('closed_at = now()', '%closing%'), ('on_hold = true, hold_reason = ''x''', '%the hold%'), ('workflow_status = ''Cancelled''', '%status%'), ('is_test = true', '%test mark%'),
  ('sell_amount = 1', '%sell amount%'), ('quoted_sell = 1', '%sell amount%'), ('paid = true', '%paid%'), ('do_issued = true', '%DO release%'), ('credit_hold = true', '%credit hold%'), ('kyc_override_id = gen_random_uuid()', '%KYC%')) v(x, y);
select pg_temp.ok('update public.ff_shipments set remark = ''a remark''');
select pg_temp.no('insert into public.ff_shipments (ref, sell_amount) values (''B9'', 5)', '%sell amount%');
select pg_temp.ok('insert into public.ff_shipments (id, ref, booking_type, number_of_containers) values (''10000000-0000-0000-0000-000000000002'', ''B2'', ''Import'', ''1'')');
insert into public.parties (id, tenant_id, country, party_type) values ('20000000-0000-0000-0000-000000000001', public.auth_tenant_id(), 'India', 'Local');
select pg_temp.no('update public.parties set country = ''China'', party_type = ''Overseas''', '%Only an Admin%');
-- F119
select pg_temp.no('update public.ff_shipments set pod_eta = ''1026-01-05'' where ref = ''B1''', '%years away%');
select pg_temp.no('update public.ff_shipments set pod_eta = current_date - 30 where ref = ''B1''', '%before POL ETD%');
select pg_temp.no('update public.ff_shipments set pol_eta = current_date - 10 where ref = ''B1''', '%before POL ETA%');
select pg_temp.no('update public.ff_shipments set do_valid_upto = ''2024-06-01'' where ref = ''B1''', '%before the vessel sailed%');
select pg_temp.no('update public.ff_shipments set number_of_containers = ''999'' where ref = ''B1''', '%1 to 99%');
select pg_temp.no('insert into public.vessel_voyages (pol_etd, pod_eta) values (''2026-12-17'', ''2026-12-02'')', '%before POL ETD%');
select pg_temp.ok('update public.ff_shipments set pol_etd = current_date - 18, pod_eta = current_date - 2 where ref = ''B1''');
reset role;
-- an old odd value does not stop another change
alter table public.ff_shipments disable trigger user; update public.ff_shipments set pod_eta = '2024-01-01' where ref = 'B2'; update public.ff_shipments set pol_etd = '2026-01-01' where ref = 'B2'; alter table public.ff_shipments enable trigger user;
set role authenticated;
select pg_temp.ok('update public.ff_shipments set remark = ''x'' where ref = ''B2''');
reset role; update public.ff_shipments set remark = null, pol_etd = null, pod_eta = null where ref = 'B2'; set role authenticated;
-- F128
insert into public.ff_containers (id, ff_shipment_id, container_no) values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'AAAU1234560'), ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'AAAU1234561');
select pg_temp.no('update public.ff_containers set cfs_out_on = ''2062-12-26''', '%Check the year%');
select pg_temp.no('update public.ff_containers set discharged_on = current_date - 40', '%before the vessel sailed%');
select pg_temp.ok('update public.ff_containers set discharged_on = current_date - 3 where container_no = ''AAAU1234560''');
select pg_temp.no('update public.ff_containers set empty_dropoff_on = current_date - 4 where container_no = ''AAAU1234560''', '%before Port in%');
select pg_temp.ok('update public.ff_containers set port_out_on = current_date - 3, cfs_in_on = current_date - 3 where container_no = ''AAAU1234560''');
select pg_temp.no('update public.ff_containers set discharged_on = current_date - 2 where container_no = ''AAAU1234560''', '%after Port out%');
select pg_temp.ok('update public.ff_containers set discharged_on = current_date - 4 where container_no = ''AAAU1234560''');
-- F120
create or replace function pg_temp.tick(p_code text, p_on date) returns text language sql as $$ select format('insert into public.ff_lifecycle_ticks (ff_shipment_id, step_id, step_name, done_on, ticked_by) select ''10000000-0000-0000-0000-000000000001'', id, name, %L, auth.uid() from public.lifecycle_steps where code = %L', p_on, p_code) $$;
select pg_temp.no(pg_temp.tick('imp_stuffing', current_date + 100), '%has not come yet%');
select pg_temp.no(pg_temp.tick('imp_cfs_out', '2016-12-24'), '%long before%');
select pg_temp.no(pg_temp.tick('imp_cfs_out', current_date - 60), '%before the vessel sailed%');
select pg_temp.no(pg_temp.tick('imp_discharged', current_date - 1), '%every container%');
select pg_temp.ok(pg_temp.tick('imp_pol_eta', current_date + 9));
select pg_temp.ok(pg_temp.tick('imp_do_received', current_date - 1));
select pg_temp.no(pg_temp.tick('imp_do_release_cha', current_date - 2), '%because it was received%');
reset role;
-- F6, F122: the DO rule
create function pg_temp.why() returns text language sql as $$ select public._rks_do_block_reason('10000000-0000-0000-0000-000000000001') $$;
select pg_temp.is(pg_temp.why(), 'No invoice is raised on this booking yet.');
insert into public.invoices (id, ff_shipment_id, doc_kind, bill_type, status, erp_ref, grand_total, got) values ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Tax Invoice', 'local', 'Paid', 'L1', 100, 100);
select pg_temp.is(pg_temp.why(), 'The freight invoice is not made yet.');
update public.ff_shipments set hbl_freight_terms = 'Prepaid' where ref = 'B1'; select pg_temp.is(pg_temp.why(), 'There is no freight invoice, because the HBL says Prepaid.');
update public.invoices set deleted_at = now() where erp_ref = 'L1'; select pg_temp.is(pg_temp.why(), 'The local invoice is not made yet. There is no freight invoice, because the HBL says Prepaid.'); update public.invoices set deleted_at = null; update public.ff_shipments set hbl_freight_terms = 'Collect' where ref = 'B1';
insert into public.invoices (id, ff_shipment_id, doc_kind, bill_type, status, erp_ref, grand_total) values ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Tax Invoice', 'freight', 'Approved', 'F1', 500);
select pg_temp.is(pg_temp.why(), 'Payment is still pending on F1.');
update public.invoices set deleted_at = now() where erp_ref = 'L1'; select pg_temp.is(pg_temp.why(), 'The local invoice is not made yet. Payment is still pending on F1.');
insert into public.invoice_lines values ('40000000-0000-0000-0000-000000000002', 'TERMINAL HANDLING CHARGES'); select pg_temp.is(pg_temp.why(), 'Payment is still pending on F1.'); -- one invoice for both
update public.invoices set deleted_at = null;
insert into public.invoices (id, ff_shipment_id, against_invoice_id, doc_kind, status, erp_ref, grand_total) values ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', 'Credit Note', 'Approved', 'CN1', 500);
select pg_temp.is(pg_temp.why(), 'An Admin has to say yes to the credit note first: CN1 on F1.');
set role authenticated; select pg_temp.no('select public.rks_credit_note_say_yes(''40000000-0000-0000-0000-000000000003'')', '%Only an Admin%');
select set_config('t.uid', '00000000-0000-0000-0000-000000000001', false);
select pg_temp.ok('select public.rks_credit_note_say_yes(''40000000-0000-0000-0000-000000000003'')'); reset role;
select pg_temp.is(pg_temp.why(), '');
-- F157: waits for the Zoho link; closes only once the DO is released, and never on hold
select pg_temp.is(public.rks_auto_close()::text, '0');
insert into public.ff_lifecycle_ticks (ff_shipment_id, step_id, step_name, done_on) select '10000000-0000-0000-0000-000000000001', id, name, current_date from public.lifecycle_steps where code = 'imp_do_release_cha';
update public.ff_shipments set on_hold = true where ref = 'B1'; select pg_temp.is(public.rks_auto_close()::text, '0');
update public.ff_shipments set on_hold = false where ref = 'B1'; select pg_temp.is(public.rks_auto_close()::text, '0');
update public.invoices set zoho_invoice_id = 'z'; select pg_temp.is(public.rks_auto_close()::text, '1');
update public.ff_shipments set reopen_until = 'infinity' where ref = 'B1'; select pg_temp.is(public.rks_auto_close()::text, '0');
\echo rules-db ok
