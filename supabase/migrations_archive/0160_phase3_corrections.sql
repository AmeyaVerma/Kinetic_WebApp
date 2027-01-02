-- Corrections found while testing 0159 (same phase).
-- 1. default_tenant_id() was "the oldest company" (Kinetic). Every table that uses it as the default for tenant_id therefore
--    filed a new row under Kinetic whichever company was open, so an RKS booking (or a port added from a booking) was refused
--    by the company rule or landed in the wrong company. It now answers the ACTIVE company, and keeps the old answer only
--    when nobody is signed in (server jobs, sign-up).
create or replace function public.default_tenant_id() returns uuid
language sql stable set search_path to 'public' as $$
  select coalesce(public.auth_tenant_id(), (select id from public.tenants order by created_at limit 1))
$$;

-- 2. can_write_ff() goes back to Admin, Operations and Sales: widening it also opened other freight tables (legs, vendor
--    lines) to Documentation. Only the shipments themselves are opened to Documentation, below.
create or replace function public.can_write_ff() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin', 'ops', 'sales')
$$;
drop policy if exists "write ff_shipments" on public.ff_shipments;
create policy "write ff_shipments" on public.ff_shipments for all
  using (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.auth_role() = 'documentation') and deleted_at is null)
  with check (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.auth_role() = 'documentation'));

-- 3. The new-booking guard must not hide the normal refusal: a role that may not write shipments is refused by the row rule,
--    not by a message about Import/Export.
create or replace function public.guard_ff_new_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rks boolean;
begin
  if auth.uid() is null then return new; end if;
  if not (public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;
  select exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') into v_rks;
  if not v_rks then return new; end if;
  if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  if not new.is_consol_parent and (
       coalesce(trim(new.commodity), '') = '' or coalesce(trim(new.packages), '') = ''
       or coalesce(trim(new.package_type), '') = '' or coalesce(trim(new.gross_weight_kg), '') = '') then
    raise exception 'Cargo is required: commodity, packages, package type and gross weight.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
