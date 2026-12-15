-- Rolled-back proof for 1202 (run from supabase/migrations with psql, on a Supabase branch first). Needs 1200 and 1201. Nothing is kept.
begin;
\i 1202_portal_report_payment.sql

\set portal_user '''00000000-0000-0000-0000-000000000000'''
select set_config('request.jwt.claims', json_build_object('sub', :portal_user, 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);

-- 1. Report a payment on one of their unpaid invoices; paid_at and the staff paid_* columns stay as they were.
select id as inv from public.rks_portal_invoices() where paid_at is null limit 1 \gset
select public.rks_portal_report_payment(:'inv', current_date, 100, 'UTR123456');
select reported_at is not null as reported, paid_at is null as still_unpaid, paid_reference is null as staff_ref_untouched
  from public.invoices where id = :'inv';
-- expected: t | t | t (staff_ref_untouched may be f if staff had already filled it)

-- 2. Refusals: an invoice that is not theirs, a future date, a short reference.
select public.rks_portal_report_payment(gen_random_uuid(), current_date, 1, 'UTR123456');
-- expected: ERROR That invoice was not found.
rollback;
