-- Read-only proof for 0942 (run from supabase/migrations with psql). Everything is rolled back.
-- The three staff readers give an Admin the same counts as the direct table reads, and refuse staff without the box.
begin;
\i 0940_finance_access_catalogue.sql
\i 0941_finance_follows_ticks.sql
\i 0942_finance_staff_reads.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

select 'open receivables' as list, (select count(*) from public.fin_ar_docs('open', date_trunc('year', now())::date, now()::date)) as via_reader,
       (select count(*) from public.invoices i where i.tenant_id = public.auth_tenant_id() and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note')
          and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false and i.paid_at is null
          and i.status not in ('Cancelled', 'Void', 'Paid') and i.invoice_date between date_trunc('year', now())::date and now()::date) as direct
union all
select 'open payables', (select count(*) from public.fin_bill_docs('open', null, null)),
       (select count(*) from public.vendor_bills b where b.tenant_id = public.auth_tenant_id() and b.status in ('Entered', 'Matched', 'Variance'))
union all
select 'bookings (5)', (select count(*) from public.fin_booking_lite(array(select id from public.ff_shipments where tenant_id = public.auth_tenant_id() order by created_at desc limit 5))), (select least(5, count(*)) from public.ff_shipments where tenant_id = public.auth_tenant_id());

create temp table who on commit drop as
select m.user_id, m.tenant_id from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role not in ('admin', 'customer', 'agent') and p.status = 'Active' and p.active_tenant_id = m.tenant_id
   and not exists (select 1 from public.access_grants g where g.user_id = m.user_id and g.key like 'fin.%')
 order by p.name limit 1;
select set_config('request.jwt.claims', json_build_object('sub', user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff from who;
insert into public.access_grants (tenant_id, user_id, key, granted_by) select tenant_id, user_id, 'fin.payables.view', 'proof 0942' from who;
select 'staff payables (ticked)' as test, count(*) as rows from public.fin_bill_docs('open', null, null);
do $$
begin
  perform * from public.fin_ar_docs('open', current_date - 30, current_date);
  raise notice 'FAIL: staff with only Payables got Receivables';
exception when insufficient_privilege or raise_exception then raise notice 'OK: staff with only Payables refused Receivables (%).', sqlerrm;
end $$;
rollback;
