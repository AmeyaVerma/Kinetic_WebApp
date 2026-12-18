-- 0635_t5_fx_rates_follow_tick
-- Redesign screen 18: Admin, and anyone holding the exchange-rate tick (home.fx_rate.use: Chitra, Sudarshan), can insert or update a rate; everyone else reads only.
-- Where ticks are not on (Kinetic, Fedrex) the old role rule stays (admin, finance, and ops outside RKS), so those companies are unchanged.
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (
    (select public.auth_role()) = 'admin'
    or public.acc_gate('home.fx_rate.use', (select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id)))))
  with check (tenant_id = (select public.auth_tenant_id()) and (
    (select public.auth_role()) = 'admin'
    or public.acc_gate('home.fx_rate.use', (select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id)))));
