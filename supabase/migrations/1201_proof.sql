-- Rolled-back proof for 1201 (run from supabase/migrations with psql, on a Supabase branch first). Needs 1200. Nothing is kept.
-- Put an RKS customer portal login's id below, and a staff user's id.
begin;
\i 1201_rks_portal_reads.sql

\set portal_user '''00000000-0000-0000-0000-000000000000'''
\set staff_user '''00000000-0000-0000-0000-000000000000'''

-- 1. The RKS customer sees only its own shipments, never a consol parent.
select set_config('request.jwt.claims', json_build_object('sub', :portal_user, 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
select count(*) as mine from public.rks_portal_shipments();
select count(*) as not_mine from public.rks_portal_shipments() s join public.ff_shipments f on f.id = s.id
 where public.portal_party_id() not in (public.try_uuid(f.booking_party_id::text), public.try_uuid(f.customer_id::text)) or f.is_consol_parent;
-- expected: mine = their bookings ; not_mine = 0

-- 2. No money, MBL, carrier, line or agent fields come back.
select pg_get_function_result('public.rks_portal_shipments()'::regprocedure) ~* '(sell|buy|mbl|carrier|line_name|agent|hold_reason)' as leaks_list,
       (select public.rks_portal_shipment((select ref from public.rks_portal_shipments() limit 1)))::text ~* '"(sell|quoted_sell|mbl_no|carrier_booking_ref|line_name|agent_[a-z_]*|hold_reason)"' as leaks_detail;
-- expected: f | f (or null when they have no shipment)

-- 3. Documents: only portal-visible, never MBL or a job order.
select count(*) filter (where slot in ('MBL','JOB_ORDER')) as internal_docs from public.rks_portal_documents();
-- expected: 0

-- 4. Invoices: only published AR invoices for their party.
select count(*) as unpublished from public.rks_portal_invoices() x join public.invoices i on i.id = x.id where not i.published_to_portal or i.type <> 'AR';
-- expected: 0

-- 5. The same login on the Kinetic address, and a staff user, get nothing.
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
select count(*) as at_kinetic from public.rks_portal_shipments();
select set_config('request.jwt.claims', json_build_object('sub', :staff_user, 'role', 'authenticated')::text, true);
select set_config('request.headers', '{}', true);
select count(*) as staff from public.rks_portal_shipments(), public.rks_portal_home() is null as staff_home_null;
-- expected: 0 ; 0 | t

rollback;
