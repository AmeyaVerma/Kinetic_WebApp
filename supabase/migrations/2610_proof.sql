-- After 2610: every line should read ok.
select 'policies' k, case when count(*) = 21 then 'ok' else 'MISSING: ' || count(*) end v
  from pg_policy where polname in ('wall_2610_company', 'wall_2610_monthly_exports', 'wall_2610_company_read')
union all select 'approve_booking_request', case when prosrc like '%tenant_id = public.auth_tenant_id() for update%' then 'ok' else 'NOT CHANGED' end from pg_proc where proname = 'approve_booking_request'
union all select 'reject_booking_request', case when prosrc like '%where id = p_request and tenant_id = public.auth_tenant_id()%' then 'ok' else 'NOT CHANGED' end from pg_proc where proname = 'reject_booking_request'
union all select 'add_vendor', case when prosrc like '%(tenant_id, name, roles)%' then 'ok' else 'NOT CHANGED' end from pg_proc where proname = 'add_vendor';
