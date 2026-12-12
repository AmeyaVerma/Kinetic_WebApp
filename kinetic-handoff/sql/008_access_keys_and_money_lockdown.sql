-- 008  Access ticks for the new Kinetic pages, and database-level lock on money for staff
-- Screen: K20 Users and roles (same page and tick model as RKS: access_catalogue + access_grants)
-- DRAFT. Dry-run locally only.
--
-- Kinetic runs on ticks (tenants.ticks_on = true, ff_rks_rules = true). Admin always passes can().
-- Money that must stay Admin only is NOT a tick: it is checked with is_admin() so nobody can tick it on
-- by mistake (K20: "Admin rows can't be unticked").

create or replace function public.kl_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as
$$ select coalesce((select (s.value)::boolean from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'kinetic_rules'), false) $$;

-- ---------------------------------------------------------------------------
-- 1. New ticks (company 'kinetic'; sort 900+ so they list after the live ones)
-- ---------------------------------------------------------------------------
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
 ('kl.fleet.view',               'kinetic','Equipment (Kinetic)','Fleet list and container detail: see','view',null,901),
 ('kl.equipment.use',            'kinetic','Equipment (Kinetic)','Record depot and port moves, pickups, holds: do','use','kl.fleet.view',902),
 ('kl.dnd.view',                 'kinetic','Equipment (Kinetic)','Free days and detention days (no amounts): see','view',null,903),
 ('kl.amounts.view',             'kinetic','Accounts (Kinetic)','Invoice, D&D and M&R amounts (never profit): see','view',null,904),
 ('kl.portal_requests.use',      'kinetic','Approvals (Kinetic)','Accept or reject portal requests (not money): do','use',null,905),
 ('kl.bl_manifest.view',         'kinetic','Documents (Kinetic)','BL and manifest desk: see','view',null,906),
 ('kl.do_desk.use',              'kinetic','Documents (Kinetic)','DO desk: issue and extend DOs: do','use','kl.bl_manifest.view',907)
on conflict (key) do nothing;
-- Presets the K20 page offers (the app ticks these; nothing here grants them):
--   Ops:  kbookings.nvocc_list.view, kbookings.nvocc_new.use, kb.*.view/use (not invoicing), kl.fleet.view, kl.equipment.use, kl.dnd.view, mnr.jobs.view
--   Docs: kbookings.nvocc_list.view, kb.documents.*, kl.bl_manifest.view, kl.do_desk.use, kl.portal_requests.use
--   Accts: kbookings.nvocc_list.view, kb.invoicing.*, acc.*, kl.amounts.view, kl.dnd.view
--   MNR:  mnr.*, kl.fleet.view, kl.dnd.view
-- Never in a preset and never tickable for Kinetic staff: soa.page.view, agents.agreement.view (see 2 below).

-- ---------------------------------------------------------------------------
-- 2. Restrictive policies: on a Kinetic tenant these tables are Admin only even if someone ticks
--    soa.page.view or agents.agreement.view for a staff user. RESTRICTIVE policies are ANDed with the
--    existing permissive ones, so RKS behaviour is unchanged (kl_tenant() is false for RKS).
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['soa_agreements','soa_months','soa_lines'] loop
    execute format('drop policy if exists "kl admin only money" on public.%I', t);
    execute format('create policy "kl admin only money" on public.%I as restrictive for all
                      using (not public.kl_tenant(tenant_id) or public.is_admin())
                      with check (not public.kl_tenant(tenant_id) or public.is_admin())', t);
  end loop;
  foreach t in array array['soa_agreement_rates','soa_agreement_dd'] loop
    execute format('drop policy if exists "kl admin only money" on public.%I', t);
    execute format('create policy "kl admin only money" on public.%I as restrictive for all
                      using (not exists (select 1 from public.soa_agreements a where a.id = agreement_id and public.kl_tenant(a.tenant_id)) or public.is_admin())
                      with check (not exists (select 1 from public.soa_agreements a where a.id = agreement_id and public.kl_tenant(a.tenant_id)) or public.is_admin())', t);
  end loop;
end $$;
-- Note: soa_agreement_rates and soa_agreement_dd have RLS enabled live; the stub enables it in test.

-- ---------------------------------------------------------------------------
-- 3. Known leaks to fix before Kinetic staff log in (found while reading the live schema, read only)
-- ---------------------------------------------------------------------------
-- a) containers.per_diem and per_diem_currency are a cost (lease rate). The live policy
--    "staff read containers" lets any staff role read every column. A screen that hides it is not enough:
--    the API returns it. Fix: move both columns to an Admin-only table, as below, then drop them from
--    containers once the app reads the new table.
create table if not exists public.container_hire_costs (
  container_id uuid primary key references public.containers(id),
  tenant_id    uuid not null default public.auth_tenant_id(),
  lessor       text,
  per_diem     numeric,
  currency     text,
  lease_ref    text,
  updated_at   timestamptz not null default now()
);
alter table public.container_hire_costs enable row level security;
drop policy if exists "kl hire costs admin" on public.container_hire_costs;
create policy "kl hire costs admin" on public.container_hire_costs for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));
-- Copy (run once, by hand, after review):
-- insert into public.container_hire_costs (container_id, tenant_id, per_diem, currency)
-- select id, tenant_id, per_diem, per_diem_currency from public.containers where per_diem is not null
-- on conflict (container_id) do nothing;
-- then, once the app no longer reads them:  alter table public.containers drop column per_diem, drop column per_diem_currency;

-- b) ff_shipments.sell_amount and quoted_sell sit on the shipment row. KLF uses the RKS rules, where the
--    read policy is acc_gate_any(list of page ticks). Anyone with one of those ticks gets the row through the
--    API, sell columns included. Check in the RKS code whether the app already strips them server-side; if
--    not, move them to an Admin-only table the same way as (a). This affects RKS too, so fix it once in the
--    shared code. Left as a note: these drafts do not change ff_shipments.

-- c) mnr_jobs.data is a jsonb readable by anyone with mnr.jobs.view. Keep amounts out of it (005 puts them in
--    mnr_estimate_line_costs).

-- d) approvals.payload / charge_payload: staff approvers read approvals. Never put sell, buy, rebate or
--    profit in a payload for a request a staff user can see. The 005 and 007 functions follow this.
