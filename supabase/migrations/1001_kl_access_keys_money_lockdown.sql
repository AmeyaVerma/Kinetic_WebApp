-- 1001  Kinetic NVOCC (P1): the 7 new ticks, and money locked to Admin on Kinetic in the database. Kinetic only.
-- Adapted from the pack draft sql/008 against main (access_new / my_access as last defined in 0833).
-- Needs 1000 (kl_tenant). NOT applied anywhere. Proof: 1001_proof.sql.
--
-- Access model (prompt): only Admin and Staff, with per-person ticks. Ops / Docs / Accts / MNR / Sales are tick
-- presets on Users & Roles, not roles. Money that must stay Admin only is never a tick: on a Kinetic tenant the
-- money keys below are refused to staff by can() and my_access() even if someone ticks them.

-- 1. New ticks (company 'kinetic', so only Kinetic's Users & Roles lists them; sort 4001+ lists them last) ----
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
 ('kl.fleet.view',          'kinetic', 'Equipment (Kinetic)', 'Fleet list, box detail and depot moves: see', 'view', null, 4001),
 ('kl.equipment.use',       'kinetic', 'Equipment (Kinetic)', 'Record depot and port moves, pickups, holds: do', 'use', 'kl.fleet.view', 4002),
 ('kl.dnd.view',            'kinetic', 'Equipment (Kinetic)', 'Free days and detention days (no amounts): see', 'view', null, 4003),
 ('kl.amounts.view',        'kinetic', 'Accounts (Kinetic)', 'Invoice, D&D and M&R amounts (never profit): see', 'view', null, 4004),
 ('kl.portal_requests.use', 'kinetic', 'Approvals (Kinetic)', 'Accept or reject portal requests (not money): do', 'use', null, 4005),
 ('kl.bl_manifest.view',    'kinetic', 'Documents (Kinetic)', 'BL and manifest desk: see', 'view', null, 4006),
 ('kl.do_desk.use',         'kinetic', 'Documents (Kinetic)', 'DO desk: issue and extend DOs: do', 'use', 'kl.bl_manifest.view', 4007)
on conflict (key) do nothing;

-- 2. Money keys that are never open to Kinetic staff, ticked or not -----------------------------------
create or replace function public.kl_money_key(p_key text) returns boolean
language sql immutable as $$
  select p_key like 'soa.%'                  -- SOA and agent settlement
      or p_key like 'agents.agreement%'      -- agency agreements, commission, agent share
      or p_key like 'rb.rates%'              -- sell, buy, rebate, profit on a booking
      or p_key like 'rep.gp%' or p_key like 'rep.profit%'
      or p_key like 'fin.%'                  -- Finance section (owner dashboard, GP, FX gain/loss)
      or p_key like 'acc.fx_rate%' or p_key = 'home.fx_rate.use'
      or p_key like 'cust.credit_limit%'
      or p_key like 'rb.on_soa_chip%'
      or p_key like 'home.cards.money%'
      or p_key like '%.sales_owner%'
$$;

create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text)
 returns boolean language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  -- 0833: on RKS an Admin-only item is never open to staff, ticked or not
  if public.is_rks_tenant(p_ten) and exists (select 1 from public.access_items i where i.key = p_key and i.company_id = p_ten and i.admin_only) then return false; end if;
  -- 1001: on Kinetic (rules on) the same holds for Admin-only items and for every money key
  if public.kl_tenant(p_ten) and (public.kl_money_key(p_key)
       or exists (select 1 from public.access_items i where i.key = p_key and i.company_id = p_ten and i.admin_only)) then return false; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $function$;

create or replace function public.my_access()
 returns table(key text) language sql stable security definer set search_path to 'public'
as $function$
  with me as (select auth.uid() as uid, public.auth_tenant_id() as ten, public.auth_role() as role, public.kl_tenant(public.auth_tenant_id()) as kl),
  mine as (select g.key from public.access_grants g, me where g.tenant_id = me.ten and g.user_id = me.uid)
  select c.key from public.access_catalogue c, me
   where me.uid is not null and me.role is not null and me.role not in ('customer', 'agent')
     and (me.role = 'admin'
          or (c.key in (select key from mine) and (c.requires is null or c.requires in (select key from mine))
              -- 0833: on RKS an Admin-only item is never open to staff
              and not (public.is_rks_tenant(me.ten) and exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only))
              -- 1001: on Kinetic neither are money keys nor Admin-only items
              and not (me.kl and (public.kl_money_key(c.key) or exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only)))))
   order by c.sort
$function$;

-- 3. SOA and agreement tables: Admin only on Kinetic, whatever is ticked (RESTRICTIVE = ANDed with the live policies) ----
do $$
declare t text;
begin
  foreach t in array array['soa_agreements','soa_months','soa_lines'] loop
    execute format('drop policy if exists "kl admin only money" on public.%I', t);
    execute format('create policy "kl admin only money" on public.%I as restrictive for all to authenticated
                      using (not public.kl_tenant(tenant_id) or public.kl_sees_profit())
                      with check (not public.kl_tenant(tenant_id) or public.kl_sees_profit())', t);
  end loop;
  foreach t in array array['soa_agreement_rates','soa_agreement_dd'] loop
    execute format('drop policy if exists "kl admin only money" on public.%I', t);
    execute format('create policy "kl admin only money" on public.%I as restrictive for all to authenticated
                      using (not exists (select 1 from public.soa_agreements a where a.id = agreement_id and public.kl_tenant(a.tenant_id)) or public.kl_sees_profit())
                      with check (not exists (select 1 from public.soa_agreements a where a.id = agreement_id and public.kl_tenant(a.tenant_id)) or public.kl_sees_profit())', t);
  end loop;
end $$;

-- 4. Days of credit: the RKS guard (0836) also covers Kinetic. A staff save never changes it; Admin unchanged. ----
create or replace function public.guard_credit_days_admin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or coalesce(public.auth_role(), '') = 'admin' or not (public.is_rks_tenant(new.tenant_id) or public.kl_tenant(new.tenant_id)) then return new; end if;
  if tg_op = 'UPDATE' then new.days_of_credit := old.days_of_credit;
  else new.days_of_credit := 0;
  end if;
  return new;
end $$;
revoke all on function public.guard_credit_days_admin() from public, anon, authenticated;

-- 5. Lease cost (per diem) out of the containers row: an Admin-only table. ----------------------------------
--    The live policy lets staff read every containers column, so a screen that hides per_diem is not enough.
--    The app reads per diem from here once this file is applied; the old columns are left in place until Siddharth
--    runs the copy below and decides to drop them (no live data is changed by this file).
create table if not exists public.container_hire_costs (
  container_id uuid primary key references public.containers(id) on delete cascade,
  tenant_id    uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  lessor       text,
  per_diem     numeric check (per_diem is null or per_diem >= 0),
  currency     text,
  lease_ref    text,
  on_hire_date  date,
  off_hire_date date,
  updated_at   timestamptz not null default now()
);
alter table public.container_hire_costs enable row level security;
revoke all on public.container_hire_costs from anon;
grant select, insert, update, delete on public.container_hire_costs to authenticated;
drop policy if exists "kl hire costs admin" on public.container_hire_costs;
create policy "kl hire costs admin" on public.container_hire_costs for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));

-- Preview (read only) of what the copy would move:
-- select c.container_no, c.per_diem, c.per_diem_currency from public.containers c
--  where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.per_diem is not null order by c.container_no;
-- Copy, for Siddharth to decide (then blank the old columns once the app no longer reads them):
-- insert into public.container_hire_costs (container_id, tenant_id, per_diem, currency)
-- select id, tenant_id, per_diem, per_diem_currency from public.containers
--  where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and per_diem is not null
-- on conflict (container_id) do nothing;
-- update public.containers set per_diem = null, per_diem_currency = null where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';

-- 6. Known leak left as a note (shared with RKS, not changed here): ff_shipments.sell_amount / quoted_sell are on the
--    row; the app reads bookings through ff_shipments_read() (0836), which blanks them for non-Admins, but a direct
--    API select of the table still returns them to anyone the row policy lets in. Fix once for both companies.
