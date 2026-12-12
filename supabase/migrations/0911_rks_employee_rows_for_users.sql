-- 0911 — Siddharth 34 (RKS): People lists every RKS user, and every RKS user has an employee row.
-- For each RKS member (Admin or Staff; customers and agents are portal logins, not employees) with no row in public.employees
-- (matched on the email, case-blind, in the same company), one row is created with the fields the HR record expects.
-- Codes continue from the highest EMP-nnnn in the company. Salary is not touched (employee_pay stays empty).
-- RKS only; Kinetic and Fedrex employees are not changed. Safe to run twice (it only fills gaps).

with rks_users as (
  select m.tenant_id, m.user_id, coalesce(nullif(trim(p.name), ''), p.email) as name, lower(trim(p.email)) as email,
         case when m.role in ('admin', 'management') then 'admin' else 'staff' end as platform_role,
         coalesce(p.created_at, now()) as created_at
    from public.memberships m
    join public.profiles p on p.id = m.user_id
   where public.is_rks_tenant(m.tenant_id)
     and m.role not in ('customer', 'agent')
     and p.email is not null
     and not exists (select 1 from public.employees e where e.tenant_id = m.tenant_id and lower(trim(e.email)) = lower(trim(p.email)))
),
numbered as (
  select u.*,
         coalesce((select max((substring(e.code from '^EMP-(\d+)$'))::int) from public.employees e where e.tenant_id = u.tenant_id), 0)
           + row_number() over (partition by u.tenant_id order by u.name, u.user_id) as n
    from rks_users u
)
insert into public.employees (id, tenant_id, code, name, email, status, data, updated_at)
select 'emp-' || n.user_id::text,
       n.tenant_id,
       'EMP-' || lpad(n.n::text, 4, '0'),
       n.name,
       n.email,
       'Active',
       jsonb_build_object(
         'id', 'emp-' || n.user_id::text,
         'code', 'EMP-' || lpad(n.n::text, 4, '0'),
         'name', n.name,
         'designation', '',
         'department', case when n.platform_role = 'admin' then 'Management' else 'Operations' end,
         'email', n.email,
         'phone', '',
         'dateOfJoining', to_char(n.created_at, 'YYYY-MM-DD'),
         'probationEndsAt', null,
         'reportingTo', null,
         'platformRole', n.platform_role,
         'status', 'Active',
         'noticeEndsAt', null,
         'exitClearance', jsonb_build_object('handover', false, 'assetsReturned', false, 'financeSettled', false),
         'leave', jsonb_build_object(
            'casual', jsonb_build_object('entitled', 12, 'used', 0, 'carriedForward', 0),
            'sick', jsonb_build_object('entitled', 12, 'used', 0, 'carriedForward', 0),
            'earned', jsonb_build_object('entitled', 15, 'used', 0, 'carriedForward', 0)),
         'documents', '[]'::jsonb,
         'createdAt', to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'createdBy', 'SQL 0911 (Siddharth 34)'),
       now()
  from numbered n
on conflict (id) do nothing;
