-- 1303 proof (read only). Run before and after 1303_kl_merge_duplicate_depots.sql.
-- 1. The 9 pairs (after: every kept record Active, every folded record Inactive/Merged with merged_into = kept id)
with p(keep_code, fold_code) as (values ('YRD-00026','d6'),('YRD-00023','d11'),('YRD-00022','d9'),('YRD-00014','d10'),('YRD-00009','d12'),
                                        ('YRD-00008','d7'),('YRD-00006','d4'),('YRD-00005','d5'),('YRD-00028','d13'))
select p.keep_code, k.status keep_status, k.city keep_city, p.fold_code, f.status fold_status, f.review_status fold_review,
       f.merged_into = k.id as fold_points_to_keep
  from p join public.empty_depots k on k.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and k.code = p.keep_code
         join public.empty_depots f on f.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and f.code = p.fold_code
 order by 1;
-- 2. Links still on a folded or deleted depot (after: all 0)
with gone as (select id from public.empty_depots where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and (merged_into is not null))
select (select count(*) from public.bookings where depot_id in (select id from gone) or return_depot_id in (select id from gone) or empty_yard_id in (select id::text from gone)) bookings,
       (select count(*) from public.empty_depot_branches where depot_id in (select id from gone)) branches,
       (select count(*) from public.empty_depot_contacts where depot_id in (select id from gone)) contacts,
       (select count(*) from public.containers where current_depot_id in (select id from gone)) fleet_fk;
-- 3. NVOCC test bookings' depots (after: 025 CCIS BHAVANI DEPOT, 026 BHAVANI EMPTY DEPOT, 027 IRAN DEPOT - BND with return Mundra Depot A,
--    028 CCIS Keavy Victory Yard (YRD-00022), 030 SAI MARINE CONTAINER SERVICES(NSA DRY); empty yard = depot on each)
select b.booking_ref, d.code depot_code, d.name depot, y.code yard_code, r.code return_code, r.name return_depot, r.status return_status
  from public.bookings b left join public.empty_depots d on d.id = b.depot_id
  left join public.empty_depots y on y.id::text = b.empty_yard_id left join public.empty_depots r on r.id = b.return_depot_id
 where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' order by 1;
-- 4. Test yards (after: d1 and d3 gone, d2 Inactive)
select code, name, status from public.empty_depots where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and code in ('d1','d2','d3') order by 1;
-- 5. Counts (17 Dec: only Kinetic has depots: 41, Active 15, merged 0 -> after: 39, Active 12, merged 9)
select tenant_id, count(*) depots, count(*) filter (where status = 'Active') active, count(*) filter (where merged_into is not null) merged
  from public.empty_depots group by 1 order by 1;
-- 6. Rows kept for undo (after: deleted 2, depot 19, ref 10)
select case when to_regclass('public._fix_1303') is null then 'no record table yet'
            else (xpath('/row/x/text()', query_to_xml('select string_agg(kind || '' '' || n, '', '' order by kind) x from (select kind, count(*) n from public._fix_1303 group by 1) z', false, true, '')))[1]::text end as fix_rows;
