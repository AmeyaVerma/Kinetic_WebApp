-- Rolled-back proof for 0830. Run in the SQL editor; everything is undone at the end.
begin;
select set_config('request.jwt.claims', '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}', true);  -- RKS staff test login
set local role authenticated;
select 'BEFORE staff' as who, tenant_id, count(*) from public.parties group by 2;       -- 267 RKS + 236 Kinetic
reset role;
\i 0830_company_isolation_parties_vendors.sql
select set_config('request.jwt.claims', '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}', true);
set local role authenticated;
select 'AFTER staff' as who, tenant_id, count(*) from public.parties group by 2;        -- only RKS 267
select 'AFTER staff branches' as who, tenant_id, count(*) from public.party_branches group by 2;
select 'AFTER staff vendors' as who, tenant_id, count(*) from public.vendors group by 2;
reset role;
select set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true);  -- RKS admin
set local role authenticated;
select 'AFTER admin' as who, tenant_id, count(*) from public.parties group by 2;        -- only RKS 267
rollback;
