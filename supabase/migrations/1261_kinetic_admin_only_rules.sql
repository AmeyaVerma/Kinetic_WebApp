-- 1261 (KR1a, 16 Dec): Kinetic gets the RKS money and Admin-only rules in three functions (KR0 S22, S23, S27).
--   set_grant        : profit / rebate / agent buy boxes can never be ticked for Staff (was RKS only).
--                      The "Kinetic-only box refused on RKS" check stays on is_rks_tenant (company data: Kinetic keeps its own boxes).
--   fin_gate         : Finance opens for staff an Admin ticked for Finance (was RKS only; the menu already shows it on Kinetic, P0).
--   fin_staff_tenant : same rule, used by the Finance reads.
-- access_new and my_access need no change: Kinetic is already covered by their kl_tenant() branch (Admin-only boxes and money boxes).
-- RKS unchanged: ff_rules_tenant() is true for RKS exactly where is_rks_tenant() was. Fedrex unchanged (false in both).

create or replace function public.set_grant(p_user uuid, p_key text, p_on boolean)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id(); v_me text; c record; v_rks boolean := public.is_rks_tenant(public.auth_tenant_id()); v_tk boolean := public.ticks_tenant(public.auth_tenant_id());
  v_ff boolean := public.ff_rules_tenant(public.auth_tenant_id()); -- 1261: RKS and Kinetic
begin
  perform public.access_admin_check(p_user);
  select * into c from public.access_catalogue where key = p_key;
  if not found then raise exception 'Unknown permission %.', p_key using errcode = 'no_data_found'; end if;
  if (c.company = 'rks' and not v_tk) or (c.company = 'kinetic' and v_rks) then raise exception 'That permission does not exist for this company.' using errcode = 'restrict_violation'; end if;
  if p_on and public.rks_sensitive_key(p_key) and v_ff and coalesce((select role from public.profiles where id = p_user), '') <> 'admin' then
    raise exception 'Profit and agent buy figures are for Admins only. They cannot be ticked for Staff.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_on then
    if c.requires is not null and not exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key = c.requires) then
      raise exception 'Tick the View first: %.', (select label from public.access_catalogue where key = c.requires) using errcode = 'restrict_violation';
    end if;
    insert into public.access_grants (tenant_id, user_id, key, granted_by) values (v_ten, p_user, p_key, 'Admin ' || coalesce(v_me, '?'))
    on conflict (tenant_id, user_id, key) do nothing;
  else
    delete from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key in (select k.key from public.access_catalogue k where k.key = p_key or k.requires = p_key);
  end if;
end $function$;

create or replace function public.fin_gate(p_keys text[])
 returns void
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is not null and (
       public.is_company_admin(v_ten)
       or (public.ff_rules_tenant(v_ten) and public.ticks_tenant(v_ten) and exists (select 1 from unnest(p_keys) k where public.can(k)))) then
    return;
  end if;
  raise exception 'You do not have access to this part of Finance. Ask an Admin to tick it in Detailed access.' using errcode = 'insufficient_privilege';
end $function$;

create or replace function public.fin_staff_tenant(p_tenant uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select auth.uid() is not null
     and p_tenant is not null
     and p_tenant = public.auth_tenant_id()
     and public.ff_rules_tenant(p_tenant)
     and public.ticks_tenant(p_tenant)
     and exists (select 1 from public.access_catalogue c where c.key like 'fin.%' and c.kind = 'view' and public.can(c.key))
$function$;
