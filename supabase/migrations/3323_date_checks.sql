-- 3323 (RKS audit F119, F120, F128). Dates that cannot be true are refused by the database, wherever they are typed. RKS only.
-- Only a value that is being changed is looked at, so an old odd date never stops another change on the same record.
--  F119 booking and voyage: POL ETA <= POL ETD <= POD ETA; FPOD ETA not before POD ETA (when the FPOD ETA itself is typed); DO valid up to not before the
--       sailing; no year far off (older than 3 years, or more than 2 years ahead); 1 to 99 containers.
--  F120 Lifecycle: a done date is not in the future, not more than a year before the booking was made, and an arrival step is not before the sailing. DO release is
--       not before DO received. "Containers discharged at POD" comes from the container dates when the booking has containers.
--  F128 containers: a date is not before the stage ahead of it or after the stage behind it, not before the sailing and not more than 60 days ahead. Past dates stay allowed.
create or replace function public._day(p date) returns text language sql immutable set search_path to 'public' as $$ select to_char(p, 'DD/MM/YYYY') $$;

create or replace function public._far_date(p date) returns boolean language sql stable set search_path to 'public' as $$
  select p is not null and (p < (now() at time zone 'Asia/Kolkata')::date - 1096 or p > (now() at time zone 'Asia/Kolkata')::date + 731)
$$;

create or replace function public.guard_ff_dates() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare o public.ff_shipments; v_eta date := public.rks_ist_date(new.pol_eta); v_etd date := public.rks_ist_date(new.pol_etd); v_pod date := public.rks_ist_date(new.pod_eta); r record; v_n numeric;
begin
  if not public.is_rks_tenant(new.tenant_id) or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' then o := old; end if;
  for r in select * from (values ('POL ETA', v_eta, public.rks_ist_date(o.pol_eta)), ('POL ETD', v_etd, public.rks_ist_date(o.pol_etd)), ('POD ETA', v_pod, public.rks_ist_date(o.pod_eta)),
      ('FPOD ETA', new.fpod_eta, o.fpod_eta), ('MBL date', new.mbl_date, o.mbl_date), ('HBL date', new.hbl_date, o.hbl_date), ('BL date', new.bl_date, o.bl_date), ('IGM date', new.igm_date, o.igm_date),
      ('DO valid up to', new.do_valid_upto, o.do_valid_upto), ('On board date', new.dsr_on_board, o.dsr_on_board), ('Arrival date', new.dsr_actual_arrival, o.dsr_actual_arrival)) x(label, n, was)
    where x.n is not null and x.n is distinct from x.was and public._far_date(x.n) limit 1 loop
    raise exception '% % is years away. Check the year.', r.label, public._day(r.n) using errcode = 'check_violation';
  end loop;
  if v_eta > v_etd and (v_eta, v_etd) is distinct from (public.rks_ist_date(o.pol_eta), public.rks_ist_date(o.pol_etd)) then
    raise exception 'POL ETD (%) is before POL ETA (%). The vessel cannot sail before it reaches the loading port.', public._day(v_etd), public._day(v_eta) using errcode = 'check_violation';
  end if;
  if v_etd > v_pod and (v_etd, v_pod) is distinct from (public.rks_ist_date(o.pol_etd), public.rks_ist_date(o.pod_eta)) then
    raise exception 'POD ETA (%) is before POL ETD (%). Change both dates together if the sailing moved.', public._day(v_pod), public._day(v_etd) using errcode = 'check_violation';
  end if;
  if new.fpod_eta < v_pod and new.fpod_eta is distinct from o.fpod_eta then
    raise exception 'FPOD ETA (%) is before POD ETA (%).', public._day(new.fpod_eta), public._day(v_pod) using errcode = 'check_violation';
  end if;
  if new.do_valid_upto < v_etd and new.do_valid_upto is distinct from o.do_valid_upto then
    raise exception 'DO valid up to (%) is before the vessel sailed (%).', public._day(new.do_valid_upto), public._day(v_etd) using errcode = 'check_violation';
  end if;
  if new.number_of_containers is distinct from o.number_of_containers and coalesce(btrim(new.number_of_containers), '') <> '' then
    v_n := nullif(regexp_replace(new.number_of_containers, '[^0-9]', '', 'g'), '')::numeric;
    if v_n is null or v_n < 1 or v_n > 99 then raise exception 'The number of containers must be from 1 to 99.' using errcode = 'check_violation'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_ff_dates() from public, anon;
-- after ab_ff_voyage_fill, which copies the voyage's dates onto the booking
drop trigger if exists ac_guard_ff_dates on public.ff_shipments;
create trigger ac_guard_ff_dates before insert or update on public.ff_shipments for each row execute function public.guard_ff_dates();

create or replace function public.guard_voyage_dates() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare o public.vessel_voyages; r record;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' then o := old; end if;
  for r in select * from (values ('POL ETA', new.pol_eta, o.pol_eta), ('POL ETD', new.pol_etd, o.pol_etd), ('POD ETA', new.pod_eta, o.pod_eta), ('IGM date', new.igm_date, o.igm_date)) x(label, n, was)
    where x.n is not null and x.n is distinct from x.was and public._far_date(x.n) limit 1 loop
    raise exception '% % is years away. Check the year.', r.label, public._day(r.n) using errcode = 'check_violation';
  end loop;
  if new.pol_eta > new.pol_etd and (new.pol_eta, new.pol_etd) is distinct from (o.pol_eta, o.pol_etd) then
    raise exception 'POL ETD (%) is before POL ETA (%). The vessel cannot sail before it reaches the loading port.', public._day(new.pol_etd), public._day(new.pol_eta) using errcode = 'check_violation';
  end if;
  if new.pol_etd > new.pod_eta and (new.pol_etd, new.pod_eta) is distinct from (o.pol_etd, o.pod_eta) then
    raise exception 'POD ETA (%) is before POL ETD (%). Change both dates together if the sailing moved.', public._day(new.pod_eta), public._day(new.pol_etd) using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.guard_voyage_dates() from public, anon;
drop trigger if exists ac_guard_voyage_dates on public.vessel_voyages;
create trigger ac_guard_voyage_dates before insert or update on public.vessel_voyages for each row execute function public.guard_voyage_dates();

create or replace function public.guard_ff_tick_date() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_sail date; v_o date; n int; k int;
begin
  if coalesce(new.skipped, false) or new.unticked_at is not null or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' and new.done_on is not distinct from old.done_on then return new; end if;
  select * into st from public.lifecycle_steps where id = new.step_id;
  select * into s from public.ff_shipments where id = new.ff_shipment_id;
  -- ticked by hand (ticked_by is set) with containers on the booking: the discharge comes from the containers' own dates
  if tg_op = 'INSERT' and new.ticked_by is not null and st.code = 'imp_discharged' then
    select count(*), count(c.discharged_on) into n, k from public.ff_containers c where c.ff_shipment_id = s.id;
    if n > 0 and k < n then raise exception 'Enter the Port in date of every container first (% of % are in). This step then ticks itself.', k, n using errcode = 'restrict_violation'; end if;
  end if;
  -- these three hold the planned date of the vessel, so they may be ahead
  if new.done_on > v_today and coalesce(st.code, '') not in ('imp_pol_eta', 'exp_etd_vessel', 'exp_eta_confirmed') then
    raise exception '"%" cannot be done on % because that day has not come yet.', new.step_name, public._day(new.done_on) using errcode = 'check_violation';
  end if;
  if new.done_on < s.created_at::date - 366 or public._far_date(new.done_on) then
    raise exception '% is long before or after this booking. Check the year.', public._day(new.done_on) using errcode = 'check_violation';
  end if;
  if st.code in ('imp_discharged', 'imp_fpod_arrived', 'imp_port_out', 'imp_cfs_in', 'imp_cfs_out', 'imp_empty_drop', 'exp_arrived_fpod') then
    v_sail := least(s.dsr_on_board, public.rks_ist_date(coalesce(s.pol_etd, s.etd)));
    if new.done_on < v_sail then raise exception '"%" on % is before the vessel sailed (%). Check the date, or correct the sailing date first.', new.step_name, public._day(new.done_on), public._day(v_sail) using errcode = 'check_violation'; end if;
  end if;
  if st.code = 'imp_do_release_cha' then
    v_o := public._ff_tick_date(s.id, 'imp_do_received');
    if new.done_on < v_o then raise exception 'The DO cannot be released on % because it was received on %.', public._day(new.done_on), public._day(v_o) using errcode = 'check_violation'; end if;
  elsif st.code = 'imp_do_received' and (tg_op = 'UPDATE' or new.ticked_by is not null) then -- a tick made by uploading the DO is never held up
    v_o := public._ff_tick_date(s.id, 'imp_do_release_cha');
    if new.done_on > v_o then raise exception 'The DO was released on %, so it was received that day or earlier.', public._day(v_o) using errcode = 'check_violation'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_ff_tick_date() from public, anon;
drop trigger if exists ac_guard_ff_tick_date on public.ff_lifecycle_ticks;
create trigger ac_guard_ff_tick_date before insert or update on public.ff_lifecycle_ticks for each row execute function public.guard_ff_tick_date();

create or replace function public.guard_ff_container_dates() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; o jsonb := '{}'; n jsonb := to_jsonb(new); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_sail date; r record; p record;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    if (new.picked_up_on, new.discharged_on, new.port_in_on, new.port_out_on, new.fpod_in_on, new.fpod_out_on, new.cfs_in_on, new.cfs_out_on, new.empty_dropoff_on, new.empty_pickup_on, new.stuffed_on, new.gate_in_on, new.sailed_on, new.empty_return_on)
       is not distinct from (old.picked_up_on, old.discharged_on, old.port_in_on, old.port_out_on, old.fpod_in_on, old.fpod_out_on, old.cfs_in_on, old.cfs_out_on, old.empty_dropoff_on, old.empty_pickup_on, old.stuffed_on, old.gate_in_on, old.sailed_on, old.empty_return_on) then return new; end if;
  end if;
  select * into s from public.ff_shipments where id = new.ff_shipment_id;
  v_sail := least(s.dsr_on_board, public.rks_ist_date(coalesce(s.pol_etd, s.etd)));
  for r in select x.dir, x.seq, x.col, x.label, (n ->> x.col)::date as d from (values
      ('Import', 1, 'discharged_on', 'Port in'), ('Import', 1, 'port_in_on', 'Port in'), ('Import', 2, 'port_out_on', 'Port out'), ('Import', 3, 'fpod_in_on', 'In at the ICD'), ('Import', 3, 'cfs_in_on', 'CFS in'),
      ('Import', 4, 'fpod_out_on', 'Out of the ICD'), ('Import', 4, 'cfs_out_on', 'CFS out'), ('Import', 5, 'empty_dropoff_on', 'Empty return'),
      ('Export', 1, 'empty_pickup_on', 'Empty picked up'), ('Export', 2, 'stuffed_on', 'Stuffed'), ('Export', 3, 'gate_in_on', 'Gated in'), ('Export', 4, 'sailed_on', 'Loaded')) x(dir, seq, col, label)
    where x.dir = s.booking_type and n ->> x.col is not null and n ->> x.col is distinct from o ->> x.col order by x.seq loop
    if r.d > v_today + 60 or public._far_date(r.d) then raise exception '% on % is %. Check the year and the month.', r.label, coalesce(new.container_no, 'this container'), public._day(r.d) using errcode = 'check_violation'; end if;
    if r.dir = 'Import' and r.d < v_sail then raise exception '% on % is %, before the vessel sailed (%).', r.label, coalesce(new.container_no, 'this container'), public._day(r.d), public._day(v_sail) using errcode = 'check_violation'; end if;
    select y.label, (n ->> y.col)::date as d into p from (values
      ('Import', 1, 'discharged_on', 'Port in'), ('Import', 2, 'port_out_on', 'Port out'), ('Import', 3, 'fpod_in_on', 'the ICD in'), ('Import', 3, 'cfs_in_on', 'CFS in'), ('Import', 4, 'fpod_out_on', 'the ICD out'), ('Import', 4, 'cfs_out_on', 'CFS out'),
      ('Export', 1, 'empty_pickup_on', 'Empty picked up'), ('Export', 2, 'stuffed_on', 'Stuffed'), ('Export', 3, 'gate_in_on', 'Gated in')) y(dir, seq, col, label)
     where y.dir = r.dir and y.seq < r.seq and (n ->> y.col)::date > r.d order by y.seq desc limit 1;
    if found then raise exception '% on % is %, before % (%).', r.label, coalesce(new.container_no, 'this container'), public._day(r.d), p.label, public._day(p.d) using errcode = 'check_violation'; end if;
    -- the other way round: a Port in moved past the Port out that is already there
    select y.label, (n ->> y.col)::date as d into p from (values
      ('Import', 2, 'port_out_on', 'Port out'), ('Import', 3, 'fpod_in_on', 'the ICD in'), ('Import', 3, 'cfs_in_on', 'CFS in'), ('Import', 4, 'fpod_out_on', 'the ICD out'), ('Import', 4, 'cfs_out_on', 'CFS out'), ('Import', 5, 'empty_dropoff_on', 'Empty return'),
      ('Export', 2, 'stuffed_on', 'Stuffed'), ('Export', 3, 'gate_in_on', 'Gated in'), ('Export', 4, 'sailed_on', 'Loaded')) y(dir, seq, col, label)
     where y.dir = r.dir and y.seq > r.seq and (n ->> y.col)::date < r.d order by y.seq limit 1;
    if found then raise exception '% on % is %, after % (%). If that date is the wrong one, correct it first.', r.label, coalesce(new.container_no, 'this container'), public._day(r.d), p.label, public._day(p.d) using errcode = 'check_violation'; end if;
  end loop;
  return new;
end $$;
revoke all on function public.guard_ff_container_dates() from public, anon;
drop trigger if exists ac_guard_ff_container_dates on public.ff_containers;
create trigger ac_guard_ff_container_dates before insert or update on public.ff_containers for each row execute function public.guard_ff_container_dates();
