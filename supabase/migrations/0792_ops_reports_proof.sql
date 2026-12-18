-- 0792 (changes 28 + 185, Reports track): READ-ONLY checks to run after 0790 and 0791, in the SQL editor. Changes nothing.
-- NOT RUN by the developer.

-- 1. Import TEU = 0: what the import bookings actually carry. Before the fix only a size at the very start of the container line
--    counted, and only the first 1000 container lines were read. Expect Dec 2026 to show about 30 import bookings with TEU > 0.
select to_char(coalesce(d.step_date::date, (s.created_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM') as month,
       count(*) as import_bookings,
       sum(greatest(coalesce(c.n, 0), public.ops_lead_int(s.number_of_containers::text))) as containers,
       sum(coalesce(c.t, 0) + greatest(greatest(coalesce(c.n, 0), public.ops_lead_int(s.number_of_containers::text)) - coalesce(c.typed, 0), 0)
           * greatest(public.ops_teu_factor(concat_ws(' ', s.size_of_container::text, s.container_type::text)), public.ops_teu_factor(s.container_type::text), public.ops_teu_factor(s.size_of_container::text))) as teu
from public.ff_shipments s
left join lateral (select min(x.step_date) as step_date from public.ff_step_dates x where x.ff_shipment_id = s.id and x.step_code = 'imp_request') d on true
left join lateral (select count(*) n, sum(public.ops_teu_factor(x.size_type::text)) t, count(*) filter (where public.ops_teu_factor(x.size_type::text) > 0) typed
                   from public.ff_containers x where x.ff_shipment_id = s.id) c on true
where s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
group by 1 order by 1 desc limit 12;

-- 2. The container size texts on import bookings, most common first (anything with teu_factor 0 is counted as "no size").
select coalesce(nullif(btrim(x.size_type), ''), '(blank)') as size_type, public.ops_teu_factor(x.size_type::text) as teu_factor, count(*)
from public.ff_containers x join public.ff_shipments s on s.id = x.ff_shipment_id
where s.booking_type = 'Import' and s.is_test = false
group by 1, 2 order by 3 desc limit 30;

-- 3. The TEU rule on known texts (expect 1,1,2,2,2,1,2,2,0).
select public.ops_teu_factor(v) from unnest(array['20GP', '22G1', '40HC', 'HC40', '45G1', '20 FT', '42G1', 'L5G1', 'HC']) v;

-- 4. Saved setups table and its four rules are there (expect 1 table, 4 policies).
select count(*) as tables from pg_tables where schemaname = 'public' and tablename = 'ops_report_setups';
select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'ops_report_setups' order by 1;

-- 5. Group view: as an Admin login this lists each company's months; as a staff login it returns no rows.
select * from public.ops_group_volumes(date '2026-04-01', date '2027-03-31');
