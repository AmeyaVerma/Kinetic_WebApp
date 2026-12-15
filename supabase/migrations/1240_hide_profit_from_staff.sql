-- 1240 (Siddharth, 16 Dec: "anywhere in the erp, no kind of profits or loss should be shown to staff").
-- Profit, margin, loss and rebate become Admin only in every company, at the database, whatever is ticked.
-- Staff keep the sell and buy figures their own work needs (quotes, invoices, vendor bills); only the result is hidden.
--   1. public.profit_key(key): the list of profit boxes. Keep it the same as src/lib/profitKeys.ts.
--   2. access_new (behind can(), fin_gate(), stmt_admin(), acc_gate()) answers false for a profit box unless Admin.
--   3. my_access() leaves profit boxes out for non-Admins, so the screens hide them too.
--   4. Detailed access shows every profit box as Admin only (access_items.admin_only), with a copy of the old values for undo.
--   5. fin_unbilled_jobs (a staff-tickable report) returns est_gp only to Admins.
-- Nothing else changes: grants already given stay in access_grants, they simply stop opening anything.

-- 1. The list
create or replace function public.profit_key(p_key text)
returns boolean language sql immutable set search_path to 'public' as $$
  select p_key is not null and (
    exists (select 1 from unnest(array[
      'rep.gp', 'rep.profit', 'rb.rates.profit', 'rb.rates.agent', 'rb.costing', 'agents.money_totals',
      'fin.home', 'fin.overview', 'fin.booking_profit', 'fin.agents', 'fin.drill', 'fin.sales',
      'fin.rep.agent_scorecard', 'fin.rep.customer_profit', 'fin.rep.fx_gain_loss', 'fin.rep.gp_per_teu',
      'fin.rep.margin_alerts', 'fin.rep.leakage', 'cfs.margin']) p
      where p_key = p or p_key like p || '.%')
    or p_key like 'soa.%'
    or p_key ~* '(^|[._])(profit|profits|margin|margins|rebate|rebates|gp|pnl|loss)([._]|$)')
$$;
grant execute on function public.profit_key(text) to authenticated;

-- 2. can() and everything built on it
create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  -- 1240: profit, margin, loss and rebate are Admin only in every company, ticked or not
  if public.profit_key(p_key) then return false; end if;
  -- 0833: on RKS an Admin-only item is never open to staff, ticked or not
  if public.is_rks_tenant(p_ten) and exists (select 1 from public.access_items i where i.key = p_key and i.company_id = p_ten and i.admin_only) then return false; end if;
  -- 1001: on Kinetic (rules on) the same holds for Admin-only items and for every money key
  if public.kl_tenant(p_ten) and (public.kl_money_key(p_key)
       or exists (select 1 from public.access_items i where i.key = p_key and i.company_id = p_ten and i.admin_only)) then return false; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $function$;

-- 3. The list of boxes the screens read
create or replace function public.my_access()
 returns table(key text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with me as (select auth.uid() as uid, public.auth_tenant_id() as ten, public.auth_role() as role, public.kl_tenant(public.auth_tenant_id()) as kl),
  mine as (select g.key from public.access_grants g, me where g.tenant_id = me.ten and g.user_id = me.uid)
  select c.key from public.access_catalogue c, me
   where me.uid is not null and me.role is not null and me.role not in ('customer', 'agent')
     and (me.role = 'admin'
          or (c.key in (select key from mine) and (c.requires is null or c.requires in (select key from mine))
              -- 1240: profit, margin, loss and rebate are Admin only in every company
              and not public.profit_key(c.key)
              -- 0833: on RKS an Admin-only item is never open to staff
              and not (public.is_rks_tenant(me.ten) and exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only))
              -- 1001: on Kinetic neither are money keys nor Admin-only items
              and not (me.kl and (public.kl_money_key(c.key) or exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only)))))
   order by c.sort
$function$;

-- 4. Detailed access shows them as Admin only (old values kept for 1240_undo.sql)
create table if not exists public._access_items_1240_before as
  select i.key, i.company_id, i.admin_only from public.access_items i where public.profit_key(i.key) and not i.admin_only;
alter table public._access_items_1240_before enable row level security;
revoke all on public._access_items_1240_before from anon, authenticated;
update public.access_items set admin_only = true where public.profit_key(key) and not admin_only;

-- 5. Unbilled jobs: the estimated GP column is for Admins only
create or replace function public.fin_unbilled_jobs(p_company text, p_from date, p_to date, p_today date)
 returns table(booking_id uuid, ref text, company text, customer text, direction text, mode text, lane text, agent text, status text, sailed date, made date, days_since_sailing integer, has_proforma boolean, est_gp jsonb)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.unbilled_jobs.view}'::text[]);
  return query select x.booking_id, x.ref, x.company, x.customer, x.direction, x.mode, x.lane, x.agent, x.status, x.sailed, x.made,
    x.days_since_sailing, x.has_proforma,
    case when public.is_company_admin(public.auth_tenant_id()) then x.est_gp else null end
  from public._fin_core_fin_unbilled_jobs(p_company, p_from, p_to, p_today) x;
end$function$;
