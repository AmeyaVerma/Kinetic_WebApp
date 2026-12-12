-- Rollback for 0720: puts back the old (slow) definitions exactly as in 0196 (party_merge_proposals) and 0508 (rks_at_risk), and the old per-row company rule. Run only if 0720 causes a problem.
create or replace function public.party_merge_proposals()
returns table (a_id uuid, a_name text, a_test boolean, b_id uuid, b_name text, b_test boolean, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can look for duplicate parties.' using errcode = 'insufficient_privilege'; end if;
  return query
    select a.id, coalesce(a.legal_name, a.display_name), a.is_test, b.id, coalesce(b.legal_name, b.display_name), b.is_test,
           case when coalesce(trim(a.gstin), '') <> '' and upper(trim(a.gstin)) = upper(trim(b.gstin)) then 'Same GSTIN'
                when coalesce(trim(a.pan), '') <> '' and upper(trim(a.pan)) = upper(trim(b.pan)) then 'Same PAN'
                when public.party_norm(coalesce(a.legal_name, a.display_name)) = public.party_norm(coalesce(b.legal_name, b.display_name)) then 'Same name'
                else 'Similar name' end
      from public.parties a join public.parties b on b.tenant_id = a.tenant_id and b.id > a.id
     where a.tenant_id = public.auth_tenant_id() and a.merged_into is null and b.merged_into is null
       and a.party_type <> 'Control' and b.party_type <> 'Control'
       and ((coalesce(trim(a.gstin), '') <> '' and upper(trim(a.gstin)) = upper(trim(b.gstin)))
         or (coalesce(trim(a.pan), '') <> '' and upper(trim(a.pan)) = upper(trim(b.pan)))
         or (public.party_norm(coalesce(a.legal_name, a.display_name)) <> '' and public.party_norm(coalesce(a.legal_name, a.display_name)) = public.party_norm(coalesce(b.legal_name, b.display_name)))
         or (length(public.party_norm(coalesce(a.legal_name, a.display_name))) >= 6 and length(public.party_norm(coalesce(b.legal_name, b.display_name))) >= 6
             and (public.party_norm(coalesce(b.legal_name, b.display_name)) like public.party_norm(coalesce(a.legal_name, a.display_name)) || '%'
               or public.party_norm(coalesce(a.legal_name, a.display_name)) like public.party_norm(coalesce(b.legal_name, b.display_name)) || '%')))
     order by 7, 2 limit 200;
end $$;
create or replace function public.rks_at_risk()
returns table (ff_id uuid, reasons text[])
language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return; end if;
  if not (public.is_admin() or public.can('rb.at_risk.view')) then return; end if;
  return query
  select r.id, r.rs from (
    select f.id,
      array_remove(array[
        case when coalesce(f.pol_etd, f.etd)::date <= v_today + 1
              and public.rks_step_docs_missing(f.id, array['imp_si_draft', 'exp_si'])
             then 'ETD is tomorrow or earlier and the SI draft is not uploaded' end,
        case when (select count(*) from public.audit_log l where l.table_name = 'ff_shipments' and l.record_id::text = f.id::text and l.action = 'UPDATE'
                    and l.old_data->>'pod_eta' is not null and l.old_data->>'pod_eta' is distinct from l.new_data->>'pod_eta') >= 3
             then 'ETA has moved 3 or more times' end,
        case when coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' then 'Lifecycle has not moved in 7 days' end,
        case when exists (select 1 from public.approvals a where a.entity_type = 'booking_hold' and a.entity_id = f.id::text and a.status = 'Pending' and a.created_at < now() - interval '24 hours')
             then 'Hold has waited for Admin approval for over 24 hours' end
      ], null) as rs
    from public.ff_shipments f
   where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
  ) r where cardinality(r.rs) > 0;
end $$;
do $$
declare t text;
begin
  foreach t in array array['vessels', 'vessel_voyages', 'sea_ports', 'sea_port_terminals'] loop
    execute format('alter policy rks_own_rows_only on public.%I using ((not public.is_rks_tenant(public.auth_tenant_id())) or (tenant_id = public.auth_tenant_id()))', t);
  end loop;
end $$;
