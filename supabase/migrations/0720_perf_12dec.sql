-- 0720 (speed, 12 Dec): four slow things found with EXPLAIN ANALYZE on live (as an RKS Admin, read only). NOT APPLIED by DEV 25.
-- Same answers as before for all four; proved by comparing old and new output (see 0720_proof.sql).
--
-- 1) readiness_checks() took 50 SECONDS (about 1,065,000 buffer reads): its "duplicate customers" count calls party_merge_proposals(), which compared every pair of
--    parties and ran party_norm() several times per pair. Now party_norm, GSTIN and PAN are worked out once per party. Measured: 49.9 s -> 0.08 s for the same 3 pairs.
create or replace function public.party_merge_proposals()
 returns table(a_id uuid, a_name text, a_test boolean, b_id uuid, b_name text, b_test boolean, reason text)
 language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.is_admin() then raise exception 'Only an Admin can look for duplicate parties.' using errcode = 'insufficient_privilege'; end if;
  return query
  with p as materialized (
    select x.id, x.is_test, coalesce(x.legal_name, x.display_name) as nm, public.party_norm(coalesce(x.legal_name, x.display_name)) as nn,
           coalesce(upper(trim(x.gstin)), '') as g, coalesce(upper(trim(x.pan)), '') as pn
      from public.parties x
     where x.tenant_id = public.auth_tenant_id() and x.merged_into is null and x.party_type <> 'Control')
  select a.id, a.nm, a.is_test, b.id, b.nm, b.is_test,
         case when a.g <> '' and a.g = b.g then 'Same GSTIN'
              when a.pn <> '' and a.pn = b.pn then 'Same PAN'
              when a.nn = b.nn then 'Same name'
              else 'Similar name' end
    from p a join p b on b.id > a.id
   where (a.g <> '' and a.g = b.g) or (a.pn <> '' and a.pn = b.pn) or (a.nn <> '' and a.nn = b.nn)
      or (length(a.nn) >= 6 and length(b.nn) >= 6 and (b.nn like a.nn || '%' or a.nn like b.nn || '%'))
   order by 7, 2 limit 200;
end $function$;

-- 2) rks_at_risk() took 4.4 s: for every open booking it counted audit_log rows with record_id::text = f.id::text, which cannot use the record_id index, so each
--    booking scanned the whole 56 MB audit table. Now the uuids are compared directly (the existing audit_log_record_idx is used). That part: 4.3 s -> 0.1 s.
create or replace function public.rks_at_risk()
 returns table(ff_id uuid, reasons text[])
 language plpgsql stable set search_path to 'public' as $function$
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
        case when (select count(*) from public.audit_log l where l.table_name = 'ff_shipments' and l.record_id = f.id and l.action = 'UPDATE'
                    and l.old_data->>'pod_eta' is not null and l.old_data->>'pod_eta' is distinct from l.new_data->>'pod_eta') >= 3
             then 'ETA has moved 3 or more times' end,
        case when coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' then 'Lifecycle has not moved in 7 days' end,
        case when exists (select 1 from public.approvals a where a.entity_type = 'booking_hold' and a.entity_id = f.id::text and a.status = 'Pending' and a.created_at < now() - interval '24 hours')
             then 'Hold has waited for Admin approval for over 24 hours' end
      ], null) as rs
    from public.ff_shipments f
   where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
  ) r where cardinality(r.rs) > 0;
end $function$;

-- 3) vessels, vessel_voyages, sea_ports, sea_port_terminals: the company rule ran auth_tenant_id() (about 1.3 ms) once PER ROW, so listing 2,500 vessels took 3.3 s.
--    Wrapped as (select ...) it runs once per query. Same rule. Expected: about 30 ms.
do $$
declare t text;
begin
  foreach t in array array['vessels', 'vessel_voyages', 'sea_ports', 'sea_port_terminals'] loop
    execute format('alter policy rks_own_rows_only on public.%I using ((not public.is_rks_tenant((select public.auth_tenant_id()))) or (tenant_id = (select public.auth_tenant_id())))', t);
  end loop;
end $$;
