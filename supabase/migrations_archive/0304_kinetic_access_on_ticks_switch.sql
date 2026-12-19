-- 0304  KP1: Kinetic can answer access checks by ticks, without turning on the RKS booking rules.
-- Adds one switch per company, tenants.ticks_on (default false = nothing changes). ticks_tenant(t) = ticks_on OR ff_rules_tenant(t).
-- acc_gate / acc_gate_any answer by ticks when ticks_tenant is true. This file does NOT turn the switch on (0305 does).
-- The booking tab rules (has_tab, tab_grants, guard_tab_edit, ff triggers) keep following ff_rks_rules and flip at KP3a.
-- Also gives each non-Admin Kinetic login the RKS-area keys that today's Kinetic role functions already let them use,
-- so flipping the switch changes nobody's access on the shared areas. New keys stay un-ticked as always.

alter table public.tenants add column if not exists ticks_on boolean not null default false;

create or replace function public.ticks_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select t.ticks_on from public.tenants t where t.id = p_tenant), false) or public.ff_rules_tenant(p_tenant)
$$;

create or replace function public.acc_gate(p_key text, p_legacy boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select case when public.ticks_tenant(public.auth_tenant_id()) then public.can(p_key) else coalesce(p_legacy, false) end
$$;

create or replace function public.acc_gate_any(p_keys text[], p_legacy boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select case when public.ticks_tenant(public.auth_tenant_id()) then exists (select 1 from unnest(p_keys) k where public.can(k)) else coalesce(p_legacy, false) end
$$;

-- Detailed access list: RKS-area keys show for any company on ticks; Kinetic-only keys (NVOCC, MNR, HR...) keep showing for a company without the RKS booking rules.
create or replace function public.person_grants(p_user uuid)
returns table(key text, page text, label text, kind text, requires text, sort integer, granted boolean, set_by text, set_at timestamp with time zone)
language plpgsql stable security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_rks boolean := public.ff_rules_tenant(public.auth_tenant_id()); v_tk boolean := public.ticks_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  return query
    select c.key, c.page, c.label, c.kind, c.requires, c.sort, (g.key is not null), g.granted_by, g.granted_at
      from public.access_catalogue c
      left join public.access_grants g on g.tenant_id = v_ten and g.user_id = p_user and g.key = c.key
     where c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks)
     order by c.sort;
end $$;

create or replace function public.set_grant(p_user uuid, p_key text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; c record; v_rks boolean := public.ff_rules_tenant(public.auth_tenant_id()); v_tk boolean := public.ticks_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  select * into c from public.access_catalogue where key = p_key;
  if not found then raise exception 'Unknown permission %.', p_key using errcode = 'no_data_found'; end if;
  if (c.company = 'rks' and not v_tk) or (c.company = 'kinetic' and v_rks) then raise exception 'That permission does not exist for this company.' using errcode = 'restrict_violation'; end if;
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
end $$;

-- Grant copy: each non-Admin Kinetic login gets the RKS-area keys its role already allowed through today's Kinetic role functions
-- (the RKS rule with the tab terms ignored, since Kinetic has no tabs yet). Keys that depend only on a sensitive-data tick are NOT copied,
-- and Lifecycle edit keys go only to the roles that can write a booking.
do $$
declare v_ten uuid := '346b813c-572d-487a-ba55-e800f04753fd';
begin
  insert into public.access_grants (tenant_id, user_id, key, granted_by)
  with u as (select m.user_id, m.role from public.memberships m where m.tenant_id = v_ten and m.role not in ('admin','customer','agent')),
  cand as (
    select u.user_id, c.key, c.requires
      from u cross join public.access_catalogue c join public.access_legacy_rules lr on lr.key = c.key
     where c.company = 'rks' and lr.rks <> '-'
       -- Lifecycle edits sit in the Bookings write rule; today only the roles that can write a booking may do them, so finance/management do not get them.
       and (c.key not like 'rb.lifecycle.%.use' and c.key <> 'rb.lifecycle.use' or u.role in ('ops','sales','documentation'))
       and exists (select 1 from unnest(string_to_array(lr.rks, '&')) t where split_part(t, ':', 1) not in ('tabV','tabE','sens','sensE'))
       and not exists (select 1 from unnest(string_to_array(lr.rks, '&')) t
                        where split_part(t, ':', 1) not in ('tabV','tabE') and not public.access_legacy_term(v_ten, u.user_id, u.role, t))
  )
  select v_ten, c.user_id, c.key, 'KP1 (copy of the access Kinetic roles already had)'
    from cand c
   where c.requires is null or exists (select 1 from cand p where p.user_id = c.user_id and p.key = c.requires)
      or exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = c.user_id and g.key = c.requires)
  on conflict (tenant_id, user_id, key) do nothing;
end $$;
