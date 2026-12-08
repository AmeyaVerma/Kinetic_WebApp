-- name: 0274_proof
-- 0274 (R5c, 8 Dec 2026): export lifecycle rules (spec 6.2, 6.3). Needs 0272 and 0273.
--  A. Step "ETD / vessel confirmed" (export) and "POL ETA confirmed" (import) are two-way with the booking's POL ETD / POL ETA:
--     saving the step date writes the booking date; changing the booking date shows on the step. The date is held, never ticked.
--  B. Step "BL released" cannot be ticked until Original, Telex or SWB is chosen (saved with the step date).
--  C. One-time: existing POL ETD / POL ETA values are copied onto those two steps (dates only; no step is ticked).

-- A1. save_ff_step now also writes the booking's own date for these two steps
create or replace function public.ff_keydate_col(p_type text, p_code text) returns text
language sql immutable as $$
  select case when p_type = 'Import' then case p_code
      when 'imp_request' then 'dsr_booking_request_sent' when 'imp_booking_confirmed' then 'dsr_booking_confirmed'
      when 'imp_si_draft' then 'dsr_si_draft' when 'imp_si_confirmed' then 'dsr_si_confirmed'
      when 'imp_bl_confirm' then 'dsr_blfinal_confirmed' when 'imp_on_board' then 'dsr_on_board'
      when 'imp_discharged' then 'dsr_actual_arrival' when 'imp_job_order' then 'dsr_cfs_nomination'
      when 'imp_odex' then 'dsr_odex' when 'imp_port_out' then 'dsr_port_out' when 'imp_empty_drop' then 'dsr_empty_dropoff'
      when 'imp_pol_eta' then 'pol_eta' end
    when p_type = 'Export' then case p_code
      when 'exp_request' then 'dsr_booking_request_sent' when 'exp_line_confirmed' then 'dsr_booking_confirmed'
      when 'exp_empty_pickup' then 'dsr_empty_pickup' when 'exp_si' then 'dsr_si_draft' when 'exp_sailed' then 'dsr_on_board'
      when 'exp_bl_draft' then 'dsr_bl_draft' when 'exp_bl_approved' then 'dsr_bl_confirm'
      when 'exp_etd_vessel' then 'pol_etd' end
  end
$$;

-- A2. the booking's date reaches the step
create or replace function public.ff_etd_step_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_code text; v_new date;
begin
  begin
    if new.booking_type is null or new.deleted_at is not null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
    if new.booking_type = 'Export' then v_code := 'exp_etd_vessel'; v_new := new.pol_etd;
    else v_code := 'imp_pol_eta'; v_new := new.pol_eta; end if;
    if v_new is null then return null; end if;
    insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
    values (new.tenant_id, new.id, v_code, v_new, 'Shipment details', 'Shipment details')
    on conflict (ff_shipment_id, step_code) do update
      set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = 'Shipment details'
      where public.ff_step_dates.step_date is distinct from excluded.step_date;
    update public.ff_lifecycle_ticks t set done_on = v_new
     from public.lifecycle_steps st
     where t.ff_shipment_id = new.id and t.step_id = st.id and st.code = v_code and t.unticked_at is null and not t.skipped and t.done_on is distinct from v_new;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists zz_ff_etd_step on public.ff_shipments;
create trigger zz_ff_etd_step after insert or update of pol_etd, pol_eta on public.ff_shipments
  for each row execute function public.ff_etd_step_trg();

-- B. BL released needs its type before it can be ticked
create or replace function public.ff_bl_released_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_code text;
begin
  if new.skipped then return new; end if;
  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code = 'exp_bl_released' and not exists (
    select 1 from public.ff_step_dates d where d.ff_shipment_id = new.ff_shipment_id and d.step_code = 'exp_bl_released' and d.choice in ('Original', 'Telex', 'SWB')
  ) then
    raise exception 'Choose how the BL was released (Original, Telex or SWB) with the Date button before ticking this step.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_bl_released_guard on public.ff_lifecycle_ticks;
create trigger aa_bl_released_guard before insert on public.ff_lifecycle_ticks for each row execute function public.ff_bl_released_guard();

-- C. one-time copy of the existing dates (dates only)
insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
select s.tenant_id, s.id, case when s.booking_type = 'Export' then 'exp_etd_vessel' else 'imp_pol_eta' end,
       case when s.booking_type = 'Export' then s.pol_etd else s.pol_eta end, 'Shipment details', 'Migration'
  from public.ff_shipments s
 where s.deleted_at is null and s.booking_type is not null and public.is_rks_tenant(s.tenant_id)
   and (case when s.booking_type = 'Export' then s.pol_etd else s.pol_eta end) is not null
on conflict (ff_shipment_id, step_code) do nothing;


do $$
declare out text := ''; kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}'; chitra text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}';
  t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; b uuid; ib uuid; sid uuid; v int; e text; d date; ticks int; steps_n int;
begin
  select count(*) into steps_n from public.ff_step_dates where step_code in ('exp_etd_vessel','imp_pol_eta');
  out := out || chr(10) || format('step dates for ETD/ETA after copy: %s', steps_n);
  select id into b from public.ff_shipments where booking_type = 'Export' and is_test = false and deleted_at is null and tenant_id = t and coalesce(lc_closed,false) = false order by ref limit 1;
  select id into ib from public.ff_shipments where booking_type = 'Import' and is_test = false and deleted_at is null and tenant_id = t and coalesce(lc_closed,false) = false order by ref limit 1;
  out := out || chr(10) || format('export %s import %s', b, ib);
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  -- booking date -> step
  reset role; update public.ff_shipments set pol_etd = date '2026-12-20' where id = b;
  select step_date into d from public.ff_step_dates where ff_shipment_id = b and step_code = 'exp_etd_vessel';
  out := out || chr(10) || format('booking ETD set 2026-12-20, step shows %s', d);
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  -- step -> booking
  select version into v from public.ff_step_dates where ff_shipment_id = b and step_code = 'exp_etd_vessel';
  perform public.save_ff_step(b, 'exp_etd_vessel', date '2026-12-22', null, coalesce(v,0), '{}'::jsonb);
  reset role; select pol_etd into d from public.ff_shipments where id = b;
  out := out || chr(10) || format('step saved 2026-12-22, booking ETD now %s', d);
  select version into v from public.ff_step_dates where ff_shipment_id = b and step_code = 'exp_etd_vessel';
  out := out || chr(10) || format('step version %s (no double bump expected: 2 changes + insert => <=3)', v);
  -- import ETA both ways
  update public.ff_shipments set pol_eta = date '2026-12-15' where id = ib;
  select step_date into d from public.ff_step_dates where ff_shipment_id = ib and step_code = 'imp_pol_eta';
  out := out || chr(10) || format('import POL ETA set 2026-12-15, step shows %s', d);
  -- BL released guard
  select id into sid from public.lifecycle_steps where code = 'exp_bl_released' and mode = 'Sea FCL' and tenant_id = t and active;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  begin perform public.tick_ff_step(b, sid, current_date, null); out := out || chr(10) || 'BL RELEASED TICKED WITHOUT CHOICE (WRONG)'; exception when others then get stacked diagnostics e = message_text; out := out || chr(10) || ('no choice refused: ' || e); end;
  begin perform public.save_ff_step(b, 'exp_bl_released', current_date, null, 0, '{"choice":"Fax"}'::jsonb); out := out || chr(10) || 'BAD CHOICE ACCEPTED (WRONG)'; exception when others then get stacked diagnostics e = message_text; out := out || chr(10) || ('bad choice refused: ' || e); end;
  perform public.save_ff_step(b, 'exp_bl_released', current_date, null, 0, '{"choice":"Telex"}'::jsonb);
  begin perform public.tick_ff_step(b, sid, current_date, null); select count(*) into ticks from public.ff_lifecycle_ticks where ff_shipment_id = b and step_id = sid and unticked_at is null; out := out || chr(10) || format('with Telex: ticked rows %s', ticks);
  exception when others then get stacked diagnostics e = message_text; out := out || chr(10) || ('with Telex still refused: ' || e); end;
  -- Chitra can save ETD
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  select version into v from public.ff_step_dates where ff_shipment_id = b and step_code = 'exp_etd_vessel';
  perform public.save_ff_step(b, 'exp_etd_vessel', date '2026-12-23', null, coalesce(v,0), '{}'::jsonb);
  out := out || chr(10) || 'Chitra saved ETD step ok';
  reset role;
  raise exception 'PROOF_RESULT:%', out;
end $$;
