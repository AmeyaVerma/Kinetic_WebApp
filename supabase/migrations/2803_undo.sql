-- Undo 2803: the write rule as before (any admin, any RKS/Kinetic staff writer, or the home.fx_rate.use tick).
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all
 using ((tenant_id = (select auth_tenant_id())) and (((select auth_role()) = 'admin') or (ff_rules_tenant(tenant_id) and (select is_staff_writer()))
        or acc_gate('home.fx_rate.use', (((select auth_role()) = any (array['admin','finance'])) or (((select auth_role()) = 'ops') and (not ff_rules_tenant(tenant_id)))))))
 with check ((tenant_id = (select auth_tenant_id())) and (((select auth_role()) = 'admin') or (ff_rules_tenant(tenant_id) and (select is_staff_writer()))
        or acc_gate('home.fx_rate.use', (((select auth_role()) = any (array['admin','finance'])) or (((select auth_role()) = 'ops') and (not ff_rules_tenant(tenant_id)))))));
drop function if exists public.fx_can_edit();
drop table if exists public.fx_rate_editors;
