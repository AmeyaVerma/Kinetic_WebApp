-- 0275 (R5d, 8 Dec 2026): free days read the new container dates.
-- ff_free_days() still looked for the OLD step names ('Containers discharged', 'Empty container returned'), which no longer exist after 0272,
-- so every booking on the new list would have shown "free days not started". It now reads, for an Import booking:
--   start = the earliest Discharged date of the containers (or the booking-level "Containers discharged at FPOD" date when no container is listed)
--   end   = the latest Empty drop-off date, only when EVERY container has one (else the free days keep running)
-- Export bookings and bookings without free days answer as before (not started).
begin;
create or replace function public.ff_free_days(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_start date; v_end date; v_used int; v_left int; n int; k int; v_last date; v_dis date;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found or s.free_days is null then return null; end if;
  if s.booking_type is distinct from 'Import' then return jsonb_build_object('free_days', s.free_days, 'started', false); end if;
  select count(*), count(empty_dropoff_on), max(empty_dropoff_on), min(discharged_on) into n, k, v_last, v_dis from public.ff_containers where ff_shipment_id = p_ff;
  v_start := coalesce(v_dis, (select d.step_date from public.ff_step_dates d where d.ff_shipment_id = p_ff and d.step_code = 'imp_discharged'));
  if n > 0 then v_end := case when k = n then v_last else null end;
  else v_end := (select d.step_date from public.ff_step_dates d where d.ff_shipment_id = p_ff and d.step_code = 'imp_empty_drop');
  end if;
  if v_start is null then return jsonb_build_object('free_days', s.free_days, 'started', false); end if;
  v_used := coalesce(v_end, (now() at time zone 'Asia/Kolkata')::date) - v_start;
  v_left := s.free_days - v_used;
  return jsonb_build_object('free_days', s.free_days, 'started', true, 'start', v_start, 'end', v_end, 'used', v_used, 'left', v_left, 'warn', v_end is null and v_left in (1, 3), 'over', v_left < 0);
end $$;
commit;
