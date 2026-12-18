-- Undo 1285: back to "agent must be RKS Global Logistics" for every company.
do $$
declare n text;
begin
  n := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  n := replace(n, $a$like case when public.is_rks_tenant(f.tenant_id) then '%RKSGLOBAL%' else '%KINETIC%' end$a$, $a$like '%RKSGLOBAL%'$a$);
  n := replace(n, $a$'Delivery agent (must be ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end || ')'$a$, $a$'Delivery agent (must be RKS Global Logistics)'$a$);
  n := replace(n, $a$'Origin agent (must be ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end || ')'$a$, $a$'Origin agent (must be RKS Global Logistics)'$a$);
  n := replace(n, $a$'booking', case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end,$a$, $a$'booking', 'RKS Global Logistics',$a$);
  n := replace(n, $a$' · delivery agent is not ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS' else 'Kinetic' end$a$, $a$' · delivery agent is not RKS'$a$);
  n := replace(n, $a$' · origin agent is not ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS' else 'Kinetic' end$a$, $a$' · origin agent is not RKS'$a$);
  execute n;
end $$;
