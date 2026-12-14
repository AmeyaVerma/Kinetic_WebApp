-- 1123 (Part B, final decisions 14 Dec, Siddharth): free days start when the vessel arrives at POD, or at FPOD when FPOD differs from POD.
-- "Free days start when the vessel arrives at POD. Where FPOD is not the same as POD, they start when it arrives at FPOD ...
--  detention is counted from that date."
--
-- ff_free_days (booking Lifecycle and Overview) and _detention_rows (Home's free days / detention lists: rks_detention_tracker,
-- rks_free_days_staff) now read the same start:
--   FPOD differs from POD: the date "Arrived at FPOD" (1121) was ticked.
--   Otherwise:             the container's own Discharged date (only once that day has come), else the date "Discharged at POD" was ticked.
-- A planned date is never taken as the start any more: since 1122 the step dates hold planned dates from POD ETA / FPOD ETA.
-- End: the container's Empty drop-off date once that day has come (else the tick of "Empty drop off").
-- _detention_rows also stops looking for the old step names 'Containers discharged' / 'Empty container returned' (gone since 0272),
-- which is why the detention lists showed every container as "Not started".
-- Same names, arguments and columns as before. ff_free_days answers two more keys: from ('POD' or 'FPOD') and ends_on.
-- Needs 1121 (ff_fpod_differs, imp_fpod_arrived).
begin;

create or replace function public._ff_tick_date(p_ff uuid, p_code text) returns date
language sql stable security definer set search_path to 'public' as $$
  select max(t.done_on) from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
   where t.ff_shipment_id = p_ff and st.code = p_code and t.unticked_at is null and not t.skipped
$$;
revoke all on function public._ff_tick_date(uuid, text) from public, anon, authenticated;

create or replace function public.ff_free_days(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date; v_end date; v_used int; v_left int; n int; k int; v_last date; v_dis date; v_fpod boolean;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found or s.free_days is null then return null; end if;
  if s.booking_type is distinct from 'Import' then return jsonb_build_object('free_days', s.free_days, 'started', false); end if;
  v_fpod := public.ff_fpod_differs(s.fpod, s.destination);
  select count(*), count(empty_dropoff_on) filter (where empty_dropoff_on <= v_today), max(empty_dropoff_on) filter (where empty_dropoff_on <= v_today),
         min(discharged_on) filter (where discharged_on <= v_today)
    into n, k, v_last, v_dis from public.ff_containers where ff_shipment_id = p_ff;
  if v_fpod then v_start := public._ff_tick_date(p_ff, 'imp_fpod_arrived');
  else v_start := coalesce(v_dis, public._ff_tick_date(p_ff, 'imp_discharged'));
  end if;
  if n > 0 then v_end := case when k = n then v_last else null end;
  else v_end := public._ff_tick_date(p_ff, 'imp_empty_drop');
  end if;
  if v_start is null then
    return jsonb_build_object('free_days', s.free_days, 'started', false, 'from', case when v_fpod then 'FPOD' else 'POD' end);
  end if;
  v_used := coalesce(v_end, v_today) - v_start;
  v_left := s.free_days - v_used;
  return jsonb_build_object('free_days', s.free_days, 'started', true, 'start', v_start, 'end', v_end, 'used', v_used, 'left', v_left,
    'warn', v_end is null and v_left in (1, 3), 'over', v_left < 0, 'from', case when v_fpod then 'FPOD' else 'POD' end, 'ends_on', v_start + s.free_days);
end $$;

create or replace function public._detention_rows(p_tenant uuid, p_test boolean default false) returns table (
  ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
  days_used integer, days_left integer, over_days integer, expected numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date d),
  base as (
    select f.id, f.ref, f.customer_name, f.line_name, f.free_days, c.container_no, c.size_type,
           case when public.ff_fpod_differs(f.fpod, f.destination) then public._ff_tick_date(f.id, 'imp_fpod_arrived')
                else coalesce(case when c.discharged_on <= td.d then c.discharged_on end, public._ff_tick_date(f.id, 'imp_discharged')) end dis,
           coalesce(case when c.empty_dropoff_on <= td.d then c.empty_dropoff_on end, public._ff_tick_date(f.id, 'imp_empty_drop')) ret
      from public.ff_shipments f cross join today td left join public.ff_containers c on c.ff_shipment_id = f.id
     where f.tenant_id = p_tenant and f.booking_type = 'Import' and f.deleted_at is null and (p_test or not coalesce(f.is_test, false))
       and f.mode in ('Sea FCL') and coalesce(f.workflow_status, '') not in ('Cancelled')
  ),
  calc as (
    select b.*, case when b.dis is null then null else coalesce(b.ret, (select d from today)) - b.dis end used from base b
  ),
  calc2 as (
    select c.*, case when c.used is null or c.free_days is null then null else c.free_days - c.used end lft,
           case when c.used is null or c.free_days is null then 0 else greatest(0, c.used - c.free_days) end ovr from calc c
  )
  select c.id, c.ref, c.customer_name, c.line_name, c.container_no, c.size_type, c.dis, c.ret, c.free_days, case when c.dis is null or c.free_days is null then null else c.dis + c.free_days end,
         c.used, c.lft, c.ovr,
         case when c.ovr > 0 and exists (select 1 from public.line_detention_slabs s where s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, ''))))
              then (select coalesce(sum(s.rate), 0) from generate_series(1, least(c.ovr, 3650)) g(n)
                     join public.line_detention_slabs s on s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, '')))
                      and g.n between s.from_day and coalesce(s.to_day, 100000)
                      and (s.size = 'ALL' or (s.size = '20' and coalesce(c.size_type, '') like '20%') or (s.size = '40' and coalesce(c.size_type, '') like '40%')))
              else null end,
         (select s2.currency from public.line_detention_slabs s2 where s2.tenant_id = p_tenant and lower(trim(s2.line_name)) = lower(trim(coalesce(c.line_name, ''))) order by s2.from_day limit 1),
         case when c.ret is not null then 'Returned' when c.dis is null then 'Not started' when c.free_days is null then 'No free days set' when c.lft < 0 then 'Over free time'
              when c.lft <= 1 then 'Ends within 1 day' when c.lft <= 3 then 'Ends within 3 days' else 'Running' end,
         case when c.ret is not null then 7 when c.dis is null then 6 when c.free_days is null then 5 when c.lft < 0 then 1 when c.lft <= 1 then 2 when c.lft <= 3 then 3 else 4 end
    from calc2 c
$$;
revoke all on function public._detention_rows(uuid, boolean) from public, anon, authenticated;
commit;
