-- 1285 (18 Dec 2026, Kinetic owners' test): the HBL/MBL check asked every Import/Export BL to name "RKS Global Logistics" as the
-- delivery/origin agent, also at Kinetic, so every Kinetic BL check came out as a mismatch and mailed "agent is not RKS".
-- Now the agent must be the booking's own company: RKS Global Logistics at RKS, Kinetic at Kinetic. Nothing else in the check changes.
-- Done by editing the live function text (so nothing else in it is touched). Undo: 1285_undo.sql puts the RKS-only text back.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  if position('%KINETIC%' in d) > 0 then raise notice '1285: already applied'; return; end if;
  n := d;
  n := replace(n, $a$public._bl_tight(v_agent_txt) like '%RKSGLOBAL%'$a$,
                  $a$public._bl_tight(v_agent_txt) like case when public.is_rks_tenant(f.tenant_id) then '%RKSGLOBAL%' else '%KINETIC%' end$a$);
  n := replace(n, $a$'Delivery agent (must be RKS Global Logistics)'$a$,
                  $a$'Delivery agent (must be ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end || ')'$a$);
  n := replace(n, $a$'Origin agent (must be RKS Global Logistics)'$a$,
                  $a$'Origin agent (must be ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end || ')'$a$);
  n := replace(n, $a$'bl', v_agent_txt, 'booking', 'RKS Global Logistics',$a$,
                  $a$'bl', v_agent_txt, 'booking', case when public.is_rks_tenant(f.tenant_id) then 'RKS Global Logistics' else 'Kinetic International Logistics' end,$a$);
  n := replace(n, $a$' · delivery agent is not RKS'$a$, $a$' · delivery agent is not ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS' else 'Kinetic' end$a$);
  n := replace(n, $a$' · origin agent is not RKS'$a$, $a$' · origin agent is not ' || case when public.is_rks_tenant(f.tenant_id) then 'RKS' else 'Kinetic' end$a$);
  if (length(n) - length(replace(n, 'is_rks_tenant(f.tenant_id)', ''))) / length('is_rks_tenant(f.tenant_id)') <> 6 then raise exception '1285: function text did not match, nothing changed'; end if;
  execute n;
end $$;
