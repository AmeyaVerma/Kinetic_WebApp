-- 4035 (28 Dec 2026, package 069): container list and dates. Three functions, one small change in each, and one default; no record is changed.
-- 1. rks_mnr_boxes: containers added in one go share the same moment, so their order was left to chance and changed after a save. Their own id now settles it.
-- 2. ff_container_steps_sync: when a container step is no longer done because a date was taken off (or Undo was pressed), the date the containers had put on that step goes too.
--    "Discharged" goes back to the POD ETA and "Sailed" to the POL ETD, the planned dates the booking itself puts there.
-- 3. guard_kl_box_date: Kinetic NVOCC. A step after the sailing (arrived, discharged, port, CFS, delivered, empty back) cannot be before the Shipped on board date of the booking.
-- 4. ff_containers.created_at: from now on every container of a list gets its own moment, so a new list stays in the order it was typed or pasted.
-- Undo: 4035_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4035) then raise exception '4035 has already been run. Nothing was changed.'; end if; end $g$;
do $x$
declare f text[]; d text;
begin
  foreach f slice 1 in array array[
    ['public.rks_mnr_boxes()',
     'order by f.ref, c.created_at nulls first;',
     'order by f.ref, c.created_at nulls first, c.id; -- 4035'],
    ['public.ff_container_steps_sync(uuid,text)',
     '''A container date was removed'');
  end if;
end',
     '''A container date was removed'');
  end if;
  -- 4035: a step that is not done any more does not keep the date the containers gave it
  if n > 0 and (k < n or v_max > v_today) and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null) then
    update public.ff_step_dates d
       set step_date = case st.code when ''imp_discharged'' then f.pod_eta::date when ''exp_sailed'' then f.pol_etd::date end,
           version = d.version + 1, updated_at = now(), updated_by_name = case when st.code in (''imp_discharged'', ''exp_sailed'') then ''Shipment details'' else ''Container dates'' end
      from public.ff_shipments f
     where f.id = p_ff and d.ff_shipment_id = p_ff and d.step_code = st.code and d.updated_by_name = ''Container dates'' and d.step_date is not null;
  end if;
end'],
    ['public.guard_kl_box_date()',
     'select x.direction, x.module into b from public.bookings x',
     'select x.direction, x.module, x.shipped_on_board into b from public.bookings x'],
    ['public.guard_kl_box_date()',
     '  select s.label, s.seq, public.kl_local_date(m.completed_at) d into r from',
     '  -- 4035: typed by a person, after the sailing in the order of steps, but dated before the ship left
  if v_seq > 6 and auth.uid() is not null and pg_trigger_depth() <= 1 and b.shipped_on_board is not null and v_d < b.shipped_on_board then
    raise exception ''% on % is %, before the ship sailed (Shipped on board %). If that sailing date is the wrong one, correct it on the booking first.'', v_label, new.container_no, public._day(v_d), public._day(b.shipped_on_board) using errcode = ''check_violation'';
  end if;
  select s.label, s.seq, public.kl_local_date(m.completed_at) d into r from']] loop
    d := pg_get_functiondef(f[1]::regprocedure);
    if not exists (select 1 from public._functions_before where migration = 4035 and signature = f[1]) then insert into public._functions_before (migration, signature, body) values (4035, f[1], d); end if;
    if (length(d) - length(replace(d, f[2], ''))) / length(f[2]) <> 1 then raise exception '4035: % has changed near: %', f[1], left(f[2], 60); end if;
    execute replace(d, f[2], f[3]);
  end loop;
end $x$;
alter table public.ff_containers alter column created_at set default clock_timestamp();
insert into public._functions_before (migration, signature, body) values (4035, '(done)', 'select 1');
notify pgrst, 'reload schema';
