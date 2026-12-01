-- 0189 Spec v3 Phase 3b (RKS): edit rules after the HBL draft is approved or released (D2), HS codes (B8), and the step count on new bookings.

------------------------------------------------------------ 1. a new booking shows its step count at once ("0 of 0 steps")
create or replace function public.ff_recompute_after_insert() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.booking_type is not null and exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then
    perform public.ff_recompute_lifecycle(new.id);
  end if;
  return null;
end $$;
drop trigger if exists zz_ff_recompute_after_insert on public.ff_shipments;
create trigger zz_ff_recompute_after_insert after insert on public.ff_shipments for each row execute function public.ff_recompute_after_insert();

do $do$ declare r record; begin
  for r in select id from public.ff_shipments where booking_type is not null and coalesce(lc_total, 0) = 0 and tenant_id in (select id from public.tenants where name ilike 'rks%') loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $do$;

------------------------------------------------------------ 2. D2: printed fields after the HBL draft is approved / released
alter table public.ff_shipments add column if not exists edit_reason text;
create table if not exists public.ff_edit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id),
  gate text not null check (gate in ('draft approved', 'released')),
  fields text not null,
  reason text not null,
  by_name text,
  by_user uuid default auth.uid(),
  at timestamptz not null default now()
);
alter table public.ff_edit_log enable row level security;
drop policy if exists "read ff edit log" on public.ff_edit_log;
create policy "read ff edit log" on public.ff_edit_log for select using (tenant_id = public.auth_tenant_id() and (select public.has_any_tab(array['freight', 'documents'])));

-- 'none', 'draft approved' or 'released'
create or replace function public.ff_edit_gate(p_ff uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and t.step_name in ('HBL and MBL released', 'BL released')) then 'released'
    when exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and t.step_name in ('HBL and MBL draft approved', 'BL draft approved')) then 'draft approved'
    else 'none' end
$$;
revoke all on function public.ff_edit_gate(uuid) from public, anon;
grant execute on function public.ff_edit_gate(uuid) to authenticated;

create or replace function public.guard_ff_print_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_gate text; v_fields text := '';
begin
  if auth.uid() is null or coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1' then
    new.edit_reason := null; return new;
  end if;
  if not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then new.edit_reason := null; return new; end if;
  if new.consignee is distinct from old.consignee then v_fields := v_fields || 'consignee, '; end if;
  if new.notify_party is distinct from old.notify_party then v_fields := v_fields || 'notify party, '; end if;
  if new.origin is distinct from old.origin then v_fields := v_fields || 'port of receipt, '; end if;
  if new.port_of_loading is distinct from old.port_of_loading then v_fields := v_fields || 'port of loading, '; end if;
  if new.destination is distinct from old.destination then v_fields := v_fields || 'port of destination, '; end if;
  if new.vessel_name is distinct from old.vessel_name then v_fields := v_fields || 'vessel, '; end if;
  if new.voyage_no is distinct from old.voyage_no then v_fields := v_fields || 'voyage, '; end if;
  if v_fields = '' then new.edit_reason := null; return new; end if;
  v_gate := public.ff_edit_gate(new.id);
  if v_gate = 'none' then new.edit_reason := null; return new; end if;
  v_fields := rtrim(v_fields, ', ');
  if coalesce(trim(new.edit_reason), '') = '' then
    raise exception 'After the HBL %, changing % needs a reason.'::text, case when v_gate = 'released' then 'is released' else 'draft is approved' end, v_fields using errcode = 'restrict_violation';
  end if;
  if v_gate = 'released' and public.auth_role() <> 'admin' then
    raise exception 'The HBL is released. Changing % needs an Admin''s approval.', v_fields using errcode = 'insufficient_privilege';
  end if;
  insert into public.ff_edit_log (tenant_id, ff_shipment_id, gate, fields, reason, by_name)
  values (new.tenant_id, new.id, v_gate, v_fields, trim(new.edit_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'));
  new.edit_reason := null;
  return new;
end $$;
drop trigger if exists aa_guard_ff_print_edit on public.ff_shipments;
create trigger aa_guard_ff_print_edit before update on public.ff_shipments for each row execute function public.guard_ff_print_edit();

------------------------------------------------------------ 3. HS codes: one or more per booking, each a code in the HS master
create or replace function public.guard_ff_hs() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare t text; d text;
begin
  if new.hs_code is not distinct from old.hs_code or coalesce(trim(new.hs_code), '') = '' then return new; end if;
  if not exists (select 1 from public.tenants x where x.id = new.tenant_id and x.name ilike 'rks%') then return new; end if;
  foreach t in array regexp_split_to_array(trim(new.hs_code), '\s*[,;]\s*') loop
    d := regexp_replace(t, '\D', '', 'g');
    if length(d) < 6 or length(d) > 10 or t !~ '^[0-9. ]+$' then raise exception '"%" is not an HS code. Use 6 to 10 digits, for example 8517.12.', t using errcode = 'check_violation'; end if;
    if not exists (select 1 from public.hs_codes h where h.code = left(d, 6)) then raise exception 'HS code % is not in the HS master.', t using errcode = 'check_violation'; end if;
  end loop;
  return new;
end $$;
drop trigger if exists aa_guard_ff_hs on public.ff_shipments;
create trigger aa_guard_ff_hs before update of hs_code on public.ff_shipments for each row execute function public.guard_ff_hs();
