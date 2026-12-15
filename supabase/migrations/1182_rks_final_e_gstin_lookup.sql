-- 1182 RKS final build, Part E: GSTIN autofill on a new party ("Typing a GSTIN on a new party fills its legal name, address and state").
-- Written only. NOT APPLIED. Apply after 1181.
-- The repo has no GSTIN lookup source, and no paid service or key was to be added. So:
--   * The form always fills what the GSTIN itself carries, with no lookup: the state (first two digits), the PAN (characters 3-12)
--     and the country India.
--   * Legal name and address come from the new edge function gstin-lookup, which stays off until BOTH are true:
--       1. this setting is switched on (Settings > Company, Admin only, "Look up GSTIN details"), and
--       2. the edge function has the secrets GSTIN_LOOKUP_URL (a GST public search API that answers GET <url>/<GSTIN>) and,
--          if that API needs one, GSTIN_LOOKUP_KEY. Nothing is set today; Ameya chooses the provider and adds them.
-- Rollback: alter table public.company_settings drop column gstin_lookup_on; drop function public.rks_set_gstin_lookup(boolean);

alter table public.company_settings add column if not exists gstin_lookup_on boolean not null default false;

create or replace function public.rks_set_gstin_lookup(p_on boolean)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_ten is null or public.auth_role() is distinct from 'admin' then
    raise exception 'Only an Admin can switch the GSTIN lookup on or off.' using errcode = 'insufficient_privilege';
  end if;
  update public.company_settings set gstin_lookup_on = coalesce(p_on, false), updated_at = now() where tenant_id = v_ten;
  return coalesce(p_on, false);
end $$;
revoke all on function public.rks_set_gstin_lookup(boolean) from public, anon;
grant execute on function public.rks_set_gstin_lookup(boolean) to authenticated;
