-- RKS final A (People and salary): "add a Driver". Adds Mehboob Fulari to RKS People as a Driver without an ERP login.
-- Only the name and role are set here. His KYC documents (PAN, Aadhaar, driving licence, bank details), phone, joining date,
-- licence expiry and salary are entered by an Admin on his People page; nothing personal is kept in this file.
-- Safe to run again (it adds him only if RKS has no person of that name).

with rks as (
  select t.id as tenant_id from public.tenants t where public.is_rks_tenant(t.id) order by t.created_at limit 1
),
nextcode as (
  select r.tenant_id,
         'EMP-' || lpad((coalesce((select max((substring(e.code from '^EMP-(\d+)$'))::int) from public.employees e where e.tenant_id = r.tenant_id), 0) + 1)::text, 4, '0') as code
    from rks r
   where not exists (select 1 from public.employees e where e.tenant_id = r.tenant_id and lower(trim(e.name)) = 'mehboob fulari')
)
insert into public.employees (id, tenant_id, code, name, email, status, data, updated_at)
select 'emp-' || gen_random_uuid()::text, n.tenant_id, n.code, 'Mehboob Fulari', null, 'Active',
       jsonb_build_object(
         'code', n.code, 'name', 'Mehboob Fulari', 'designation', 'Driver', 'department', 'Transport',
         'email', '', 'phone', '', 'dateOfJoining', null, 'licenceExpiry', null,
         'platformRole', 'none', 'status', 'Active',
         'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'createdBy', 'SQL 1104 (RKS final decisions, People)'),
       now()
  from nextcode n;

-- the id inside data matches the row id (the HR screens read it from data)
update public.employees set data = data || jsonb_build_object('id', id)
 where name = 'Mehboob Fulari' and data->>'createdBy' = 'SQL 1104 (RKS final decisions, People)' and coalesce(data->>'id', '') <> id;
