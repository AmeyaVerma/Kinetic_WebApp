-- 0274 (R5c, 8 Dec 2026): export lifecycle rules (spec 6.2, 6.3). Needs 0272 and 0273.
--  A. Step "ETD / vessel confirmed" (export) and "POL ETA confirmed" (import) are two-way with the booking's POL ETD / POL ETA:
--     saving the step date writes the booking date; changing the booking date shows on the step. The date is held, never ticked.
--  B. Step "BL released" cannot be ticked until Original, Telex or SWB is chosen (saved with the step date).
--  C. One-time: existing POL ETD / POL ETA values are copied onto those two steps (dates only; no step is ticked).
begin;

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

commit;
