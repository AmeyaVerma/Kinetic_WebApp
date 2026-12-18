-- 0790 (changes 28 + 185, Reports track): saved setups for the master report builder on the RKS Reports page.
-- NOT APPLIED. Files only: Ameya applies it when he says yes.
-- One row = one named report setup (filters, period, grouping, measures, sort). Operations only: a setup holds field names and
--   values (customer, POL, POD ...), never an amount.
-- Who sees what: a person reads their own setups and the ones their colleagues in the same company marked "shared"; they change
--   and remove only their own. Nothing crosses companies.
-- Until this is applied the screen keeps setups in the person's browser and says so.

create table if not exists public.ops_report_setups (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  setup      jsonb not null check (jsonb_typeof(setup) = 'object'),
  shared     boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id, name)
);
create index if not exists ops_report_setups_tenant_idx on public.ops_report_setups (tenant_id, shared);

alter table public.ops_report_setups enable row level security;

drop policy if exists "read report setups" on public.ops_report_setups;
create policy "read report setups" on public.ops_report_setups for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (user_id = (select auth.uid()) or shared));

drop policy if exists "add own report setups" on public.ops_report_setups;
create policy "add own report setups" on public.ops_report_setups for insert to authenticated
  with check (tenant_id = (select public.auth_tenant_id()) and user_id = (select auth.uid()));

drop policy if exists "change own report setups" on public.ops_report_setups;
create policy "change own report setups" on public.ops_report_setups for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and user_id = (select auth.uid()))
  with check (tenant_id = (select public.auth_tenant_id()) and user_id = (select auth.uid()));

drop policy if exists "remove own report setups" on public.ops_report_setups;
create policy "remove own report setups" on public.ops_report_setups for delete to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and user_id = (select auth.uid()));

create or replace function public.ops_report_setups_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists ops_report_setups_touch on public.ops_report_setups;
create trigger ops_report_setups_touch before update on public.ops_report_setups for each row execute function public.ops_report_setups_touch();

grant select, insert, update, delete on public.ops_report_setups to authenticated;
