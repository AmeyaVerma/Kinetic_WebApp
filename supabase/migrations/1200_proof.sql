-- Rolled-back proof for 1200 (run from supabase/migrations with psql, on a Supabase branch or on live with Ameya's yes). Nothing is kept.
-- Pick one portal login that has a portal account at Kinetic and one staff user, and put their ids below.
begin;
\i 1200_portal_company_lock.sql

-- 1. Codes: one tenant each, with the kinds the pack gives.
select portal_code, name, portal_kinds from public.tenants where portal_code is not null order by portal_code;
-- expected: fedrex | Fedrex ... | {} ; kinetic | Kinetic Line | {customer,agent} ; rks | RKS Global Logistics | {customer}

-- 2. No header: request_company_code() is null, so the old logic runs.
select set_config('request.headers', '{}', true);
select public.request_company_code() as no_header;
-- expected: null

-- 3. A portal login with a Kinetic portal account (replace the id).
\set portal_user '''00000000-0000-0000-0000-000000000000'''
select set_config('request.jwt.claims', json_build_object('sub', :portal_user, 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
select public.portal_login_check('kinetic') as at_kinetic, (public.auth_tenant_id() = (select id from public.tenants where portal_code = 'kinetic')) as kinetic_tenant;
-- expected: customer (or agent) | t
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
select public.portal_login_check('rks') as at_rks, public.auth_tenant_id() as rks_tenant;
-- expected, when they have no RKS portal account: null | null (they see nothing at RKS)
select set_config('request.headers', '{"x-sd-company":"fedrex"}', true);
select public.portal_login_check('fedrex') as at_fedrex, public.auth_tenant_id() as fedrex_tenant;
-- expected: null | null (Fedrex runs no portal)

-- 4. A staff user (replace the id): no header gives the same tenant as before 1200; a header for a company they are a member of gives it.
\set staff_user '''00000000-0000-0000-0000-000000000000'''
select set_config('request.jwt.claims', json_build_object('sub', :staff_user, 'role', 'authenticated')::text, true);
select set_config('request.headers', '{}', true);
select public.auth_tenant_id() as staff_no_header;
-- expected: their active company, as before
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
select public.portal_login_check('kinetic') as staff_check, public.auth_tenant_id() as staff_kinetic;
-- expected: staff | Kinetic's id when they are a Kinetic member; null | null when they are not

-- 5. Grants: the helper is closed to callers; the check is open to signed-in users only.
select has_function_privilege('anon', 'public.portal_login_check(text)', 'execute') as anon_check,
       has_function_privilege('authenticated', 'public.portal_login_check(text)', 'execute') as authed_check,
       has_function_privilege('authenticated', 'public.company_access_kind(uuid, uuid)', 'execute') as authed_helper;
-- expected: f | t | f

rollback;
