-- 2474 (Siddharth, 21 Dec 2026, his words): "i meant the indivuals erps are in sync within itself".
--
-- RKS and Kinetic freight jobs keep the same event twice: a Key date on the booking (dsr_* columns, read by the DSR) and the tick of its
-- lifecycle step (ff_lifecycle_ticks.done_on). ff_sync_keydates copies a Key date to the step's planned date only, never to the tick, and a
-- tick never reached the Key date. On 21 Dec, 40 ticked steps had a blank Key date (booking request sent 16, CFS nomination 5, on board 4,
-- arrival 4, port out 4, ...) and 14 had a different one (BL final confirmed 11, on board 2, SI draft 1).
-- After, both ways, for the steps ff_keydate_code maps to a Key date:
--   1) Ticking a step (or changing its date) sets the Key date to the tick's date. Unticking clears the Key date if it held that date.
--   2) Changing a Key date moves the date of the step's live tick. It does not tick an unticked step: a Key date may be typed ahead.
-- Locked bookings and ticks a guard refuses are skipped; the tick or the Key date edit itself always goes through.
-- Blank Key dates are filled from ticks by 2479 (section E), run separately. Undo: 2474_undo.sql.
begin;

-- The Key date column for a step code (inverse of ff_keydate_code).
create or replace function public.ff_keydate_col(p_type text, p_code text)
returns text language sql stable set search_path to 'public' as $$
  select x.col from unnest(array['dsr_booking_request_sent','dsr_booking_confirmed','dsr_si_draft','dsr_si_confirmed','dsr_blfinal_confirmed',
                                 'dsr_on_board','dsr_actual_arrival','dsr_cfs_nomination','dsr_odex','dsr_port_out','dsr_empty_dropoff',
                                 'dsr_empty_pickup','dsr_bl_draft','dsr_bl_confirm']) x(col)
   where public.ff_keydate_code(p_type, x.col) = p_code limit 1 $$;

-- 1) Tick -> Key date
create or replace function public.ff_tick_to_keydate()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_key_change text := coalesce(current_setting('app.key_change', true), ''); p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); p_keydate_tick_sync text := coalesce(current_setting('app.keydate_tick_sync', true), ''); v_code text; v_type text; v_col text; v_new date; v_old date; v_live boolean; v_was boolean;
begin
  if coalesce(current_setting('app.keydate_tick_sync', true), '') = '1' then return null; end if;
  select st.code into v_code from public.lifecycle_steps st where st.id = new.step_id;
  select s.booking_type into v_type from public.ff_shipments s where s.id = new.ff_shipment_id and s.deleted_at is null;
  v_col := public.ff_keydate_col(v_type, v_code);
  if v_col is null then return null; end if;
  v_live := new.unticked_at is null and not coalesce(new.skipped, false);
  v_was := tg_op = 'UPDATE' and old.unticked_at is null and not coalesce(old.skipped, false);
  if v_live then
    if v_was and new.done_on is not distinct from old.done_on then return null; end if;
    v_new := new.done_on;
  elsif v_was then
    v_old := old.done_on; v_new := null;  -- unticked: clear the Key date only if it still holds the tick's date
  else
    return null;
  end if;
  perform set_config('app.keydate_tick_sync', '1', true);
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  begin
    if v_live then
      execute format('update public.ff_shipments set %1$I = $1 where id = $2 and %1$I is distinct from $1', v_col) using v_new, new.ff_shipment_id;
    else
      execute format('update public.ff_shipments set %1$I = null where id = $1 and %1$I = $2', v_col) using new.ff_shipment_id, v_old;
    end if;
  exception when others then null;
  end;
  perform set_config('app.key_change', p_key_change, true);
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  perform set_config('app.keydate_tick_sync', p_keydate_tick_sync, true);
  return null;
end $$;

drop trigger if exists zz_ff_tick_to_keydate on public.ff_lifecycle_ticks;
create trigger zz_ff_tick_to_keydate after insert or update on public.ff_lifecycle_ticks
  for each row execute function public.ff_tick_to_keydate();

-- 2) Key date -> the live tick's date
create or replace function public.ff_keydate_to_tick()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare p_lifecycle_apply text := coalesce(current_setting('app.lifecycle_apply', true), ''); p_keydate_tick_sync text := coalesce(current_setting('app.keydate_tick_sync', true), ''); r record; v_code text;
begin
  if coalesce(current_setting('app.keydate_tick_sync', true), '') = '1' then return null; end if;
  if new.booking_type is null or new.deleted_at is not null then return null; end if;
  perform set_config('app.keydate_tick_sync', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select * from (values
      ('dsr_booking_request_sent', new.dsr_booking_request_sent, old.dsr_booking_request_sent),
      ('dsr_booking_confirmed', new.dsr_booking_confirmed, old.dsr_booking_confirmed),
      ('dsr_si_draft', new.dsr_si_draft, old.dsr_si_draft),
      ('dsr_si_confirmed', new.dsr_si_confirmed, old.dsr_si_confirmed),
      ('dsr_blfinal_confirmed', new.dsr_blfinal_confirmed, old.dsr_blfinal_confirmed),
      ('dsr_on_board', new.dsr_on_board, old.dsr_on_board),
      ('dsr_actual_arrival', new.dsr_actual_arrival, old.dsr_actual_arrival),
      ('dsr_cfs_nomination', new.dsr_cfs_nomination, old.dsr_cfs_nomination),
      ('dsr_odex', new.dsr_odex, old.dsr_odex),
      ('dsr_port_out', new.dsr_port_out, old.dsr_port_out),
      ('dsr_empty_dropoff', new.dsr_empty_dropoff, old.dsr_empty_dropoff),
      ('dsr_empty_pickup', new.dsr_empty_pickup, old.dsr_empty_pickup),
      ('dsr_bl_draft', new.dsr_bl_draft, old.dsr_bl_draft),
      ('dsr_bl_confirm', new.dsr_bl_confirm, old.dsr_bl_confirm)
    ) x(col, nv, ov) where x.nv is distinct from x.ov and x.nv is not null loop
    v_code := public.ff_keydate_code(new.booking_type, r.col);
    continue when v_code is null;
    begin
      update public.ff_lifecycle_ticks t set done_on = r.nv
        from public.lifecycle_steps st
       where t.ff_shipment_id = new.id and t.step_id = st.id and st.code = v_code
         and t.unticked_at is null and not coalesce(t.skipped, false) and t.done_on is distinct from r.nv;
    exception when others then null;
    end;
  end loop;
  perform set_config('app.lifecycle_apply', p_lifecycle_apply, true);
  perform set_config('app.keydate_tick_sync', p_keydate_tick_sync, true);
  return null;
end $$;

drop trigger if exists zz_ff_keydate_to_tick on public.ff_shipments;
create trigger zz_ff_keydate_to_tick after update of dsr_booking_request_sent, dsr_booking_confirmed, dsr_si_draft, dsr_si_confirmed,
  dsr_blfinal_confirmed, dsr_on_board, dsr_actual_arrival, dsr_cfs_nomination, dsr_odex, dsr_port_out, dsr_empty_dropoff,
  dsr_empty_pickup, dsr_bl_draft, dsr_bl_confirm on public.ff_shipments
  for each row execute function public.ff_keydate_to_tick();

commit;
