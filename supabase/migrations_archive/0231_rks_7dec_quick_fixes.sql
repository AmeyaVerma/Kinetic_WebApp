-- 0231: Siddharth's 7 Dec changes, batch 1 (quick fixes). RKS only; Kinetic is untouched.
--  1. Phase 12: RKS gets its own container-type master, the standard ISO set, each with its size (Phase 11 VGM reads it).
--  2. Phase 5:  Mode can be changed on an RKS booking only until a Tax Invoice is issued or the BL is released.

-- 1. Container types for RKS (name = the code people write on the booking; size_ft drives VGM)
insert into public.container_types (tenant_id, name, iso_code, size_ft, category, high_cube, teu, active)
select t.id, v.name, v.iso, v.size, v.cat, v.hc, case when v.size = 20 then 1 else 2 end, true
from public.tenants t
cross join (values
  ('20GP', '22G1', 20, 'Dry', false), ('20HC', '25G1', 20, 'Dry', true),
  ('40GP', '42G1', 40, 'Dry', false), ('40HC', '45G1', 40, 'Dry', true), ('45HC', 'L5G1', 45, 'Dry', true),
  ('20RF', '22R1', 20, 'Reefer', false), ('40RF', '42R1', 40, 'Reefer', false), ('40RH', '45R1', 40, 'Reefer', true),
  ('20OT', '22U1', 20, 'Open top', false), ('40OT', '42U1', 40, 'Open top', false), ('40HC OT', '45U1', 40, 'Open top', true),
  ('20FR', '22P1', 20, 'Flat rack', false), ('40FR', '42P1', 40, 'Flat rack', false),
  ('20PL', '22P0', 20, 'Platform', false), ('40PL', '42P0', 40, 'Platform', false),
  ('20TK', '22T0', 20, 'Tank', false), ('40TK', '42T0', 40, 'Tank', false),
  ('20VH', '22V0', 20, 'Ventilated', false), ('20BU', '22B0', 20, 'Bulk', false)
) as v(name, iso, size, cat, hc)
where t.name ilike 'rks%'
on conflict (tenant_id, name) do nothing;

-- 2. Mode lock (Siddharth, 7 Dec: "Mode can be edited only before a BL or Tax Invoice exists")
create or replace function public.guard_ff_mode_change() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.mode is not distinct from old.mode then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = new.id and lower(coalesce(i.doc_kind, '')) like '%tax%'
               and (i.locked_at is not null or i.status not in ('Draft', 'Cancelled', 'Rejected'))) then
    raise exception 'Mode is locked: a Tax Invoice is issued on this booking.' using errcode = 'restrict_violation';
  end if;
  if public.ff_edit_gate(new.id) = 'released' then
    raise exception 'Mode is locked: the BL is released.' using errcode = 'restrict_violation';
  end if;
  if new.mode not in ('Sea FCL', 'Sea LCL', 'Air') then
    raise exception 'The mode must be Sea FCL, Sea LCL or Air.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_mode_change on public.ff_shipments;
create trigger aa_guard_ff_mode_change before update of mode on public.ff_shipments
  for each row execute function public.guard_ff_mode_change();

-- 3. Phase 20: at RKS the Control tabs (Approvals, Reports, Master Data, Users & Roles) are Admin only on the SERVER too.
--    A per-user tick or a role default can no longer open them for anyone else. Settings is not a server tab and stays open.
create or replace function public.has_tab(p_tab text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_status text; v_g boolean;
begin
  if auth.uid() is null then return true; end if;
  select status into v_status from public.profiles where id = auth.uid();
  if v_status in ('Pending KYC', 'Rejected', 'Suspended') then return false; end if;
  if not public.is_rks_tenant(v_ten) then return true; end if;
  if v_role in ('customer', 'agent') then return true; end if;
  if v_role = 'admin' then return true; end if;
  if p_tab in ('approvals', 'reports', 'master', 'users') then return false; end if;  -- 7 Dec: Control is Admin only
  select granted into v_g from public.tab_grants where tenant_id = v_ten and user_id = auth.uid() and tab = p_tab;
  if found then return v_g; end if;
  return public.tab_default(v_role, p_tab);
end $function$;
