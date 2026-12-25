-- 1410 proof (read only, run after the apply). Expected on 18 Dec 2026 data:
--   1 Kinetic boxes 346 (344 + 2 added); with a grade 336 (A 69, B 237, C 30); build month 328; no build year 8
--   2 states: available 277, empty_out 23, on_vessel 20 (14 linked to their booking), damaged 14, discharged 2, off_hire 10
--   3 places: Nhava Sheva 143, Bandar Abbas 143 (Iran depot 122, Star Marine 21), Mundra 30, Sohar 20 (Al Marsa 13, Lotus 7)
--   4 floor (plank) note 16; 5 RKS and Fedrex rows: grade, build month and note all blank
select count(*) boxes, count(grade) graded, count(*) filter (where grade = 'A') a, count(*) filter (where grade = 'B') b,
       count(*) filter (where grade = 'C') c, count(manufacture_month) with_month, count(*) filter (where grade is not null and manufacture_year is null) no_year
  from public.containers where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
select fleet_status, count(*), count(current_booking_id) linked from public.containers where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' group by 1 order by 2 desc;
select c.current_port, e.name depot, count(*) from public.containers c left join public.empty_depots e on e.id = c.current_depot_id
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.fleet_status <> 'off_hire' group by 1, 2 order by 1, 3 desc;
select count(*) floor_note from public.containers where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and condition_note = 'Floor (plank) repair';
select tenant_id, count(grade) graded, count(manufacture_month) months, count(condition_note) notes
  from public.containers where tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd' group by 1;
