-- name: 0275_proof
-- 0275 (R5d, 8 Dec 2026): free days read the new container dates.
-- ff_free_days() still looked for the OLD step names ('Containers discharged', 'Empty container returned'), which no longer exist after 0272,
-- so every booking on the new list would have shown "free days not started". It now reads, for an Import booking:
--   start = the earliest Discharged date of the containers (or the booking-level "Containers discharged at FPOD" date when no container is listed)
--   end   = the latest Empty drop-off date, only when EVERY container has one (else the free days keep running)
-- Export bookings and bookings without free days answer as before (not started).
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

do $$
declare out text := ''; kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}';
  t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; b uuid; c1 uuid; c2 uuid; r jsonb;
begin
  select id into b from public.ff_shipments where booking_type = 'Import' and is_test = false and deleted_at is null and tenant_id = t and coalesce(lc_closed,false) = false order by ref limit 1;
  update public.ff_shipments set free_days = 7, number_of_containers = '2' where id = b;
  delete from public.ff_containers where ff_shipment_id = b;
  set local session_replication_role = replica;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, discharged_on) values (t, b, 'TEST0000001', current_date - 4) returning id into c1;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, discharged_on) values (t, b, 'TEST0000002', current_date - 2) returning id into c2;
  set local session_replication_role = origin;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  r := public.ff_free_days(b); out := out || chr(10) || 'discharged 4 and 2 days ago, free 7: ' || r::text;
  reset role; update public.ff_containers set empty_dropoff_on = current_date - 1 where id = c1;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  r := public.ff_free_days(b); out := out || chr(10) || 'one container returned: ' || r::text;
  reset role; update public.ff_containers set empty_dropoff_on = current_date where id = c2;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  r := public.ff_free_days(b); out := out || chr(10) || 'both returned: ' || r::text;
  reset role;
  raise exception 'PROOF_RESULT:%', out;
end $$;
