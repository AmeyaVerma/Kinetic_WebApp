-- Undo 2432. Ticks on the step are kept in ff_lifecycle_ticks only if any exist; the step is deactivated, not deleted, when ticked.
begin;
drop function if exists public.rks_export_bl_release();
update public.lifecycle_steps set active = false
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and code = 'exp_cust_bl_released'
   and exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = lifecycle_steps.id);
delete from public.lifecycle_steps s
 where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.code = 'exp_cust_bl_released'
   and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = s.id);
commit;
