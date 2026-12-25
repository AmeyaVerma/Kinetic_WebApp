-- 2803 (Siddharth, 22 Dec, access plan): "only Sudarshan sir and me can edit" the exchange rate; everyone else sees it.
-- The rate is already one rate for RKS and Kinetic (fx_mirror_sister copies the rate, its proof and its change history to the
-- sister company). This only narrows who may enter, change or remove a rate at RKS and Kinetic: the people listed in
-- fx_rate_editors. Fedrex is unchanged. Undo: 2803_undo.sql.
create table if not exists public.fx_rate_editors (user_id uuid primary key references public.profiles(id) on delete cascade, note text);
alter table public.fx_rate_editors enable row level security;
revoke all on public.fx_rate_editors from anon, authenticated;
insert into public.fx_rate_editors (user_id, note) values
  ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'Siddharth Singh'),
  ('be7d3715-3883-4584-82d2-323e96d64cc8', 'Sudarshan Birwedkar')
on conflict do nothing;

create or replace function public.fx_can_edit() returns boolean
 language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.fx_rate_editors e where e.user_id = auth.uid())
$$;
revoke all on function public.fx_can_edit() from public, anon;
grant execute on function public.fx_can_edit() to authenticated;

drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all
 using ((tenant_id = (select public.auth_tenant_id()))
        and (case when public.ff_rules_tenant(tenant_id) then (select public.fx_can_edit())
                  else ((select public.auth_role()) = 'admin' or public.acc_gate('home.fx_rate.use', (select public.auth_role()) = any (array['admin', 'finance']) or (select public.auth_role()) = 'ops')) end))
 with check ((tenant_id = (select public.auth_tenant_id()))
        and (case when public.ff_rules_tenant(tenant_id) then (select public.fx_can_edit())
                  else ((select public.auth_role()) = 'admin' or public.acc_gate('home.fx_rate.use', (select public.auth_role()) = any (array['admin', 'finance']) or (select public.auth_role()) = 'ops')) end));
