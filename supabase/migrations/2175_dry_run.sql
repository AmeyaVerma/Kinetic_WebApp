-- Read-only: what 2175 would do on RKS. Typed vessels that match the master, names it would add, and the voyage groups whose bookings
-- disagree on dates today (each gets the dates of the booking changed last).
with s as (
  select id, ref, created_at, vessel_id, voyage_id,
         upper(trim(case when coalesce(trim(voyage_no), '') <> '' and upper(trim(vessel_name)) like '% ' || upper(trim(voyage_no))
                         then left(trim(vessel_name), length(trim(vessel_name)) - length(trim(voyage_no)) - 1) else vessel_name end)) as cn,
         nullif(upper(trim(coalesce(voyage_no, ''))), '') as vy
    from public.ff_shipments
   where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and deleted_at is null and not coalesce(is_test, false)
     and not coalesce(lc_closed, false) and coalesce(workflow_status, '') not in ('Closed', 'Cancelled')
     and coalesce(trim(vessel_name), '') <> '' and (vessel_id is null or voyage_id is null)
)
select 'vessel matched' as what, cn as name, count(*) as bookings from s
 where vessel_id is null and exists (select 1 from public.vessels v where v.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and v.merged_into is null and upper(trim(v.name)) = s.cn)
 group by cn
union all
select 'vessel to add', cn, count(*) from s
 where vessel_id is null and not exists (select 1 from public.vessels v where v.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and v.merged_into is null and upper(trim(v.name)) = s.cn)
 group by cn
union all
select 'vessel only (no voyage no.)', cn, count(*) from s where vy is null group by cn
order by 1, 2;
