-- 1240 undo: puts access_new, my_access and fin_unbilled_jobs back as they were on 16 Dec, restores the Admin only marks, drops profit_key.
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
              -- 0833: on RKS an Admin-only item is never open to staff
              and not (public.is_rks_tenant(me.ten) and exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only))
              -- 1001: on Kinetic neither are money keys nor Admin-only items
              and not (me.kl and (public.kl_money_key(c.key) or exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only)))))
   order by c.sort
$function$;

create or replace function public.fin_unbilled_jobs(p_company text, p_from date, p_to date, p_today date)
 returns table(booking_id uuid, ref text, company text, customer text, direction text, mode text, lane text, agent text, status text, sailed date, made date, days_since_sailing integer, has_proforma boolean, est_gp jsonb)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.unbilled_jobs.view}'::text[]);
  return query select * from public._fin_core_fin_unbilled_jobs(p_company, p_from, p_to, p_today);
end$function$;

update public.access_items i set admin_only = b.admin_only
  from public._access_items_1240_before b where b.key = i.key and b.company_id = i.company_id;
drop table if exists public._access_items_1240_before;
drop function if exists public.profit_key(text);
