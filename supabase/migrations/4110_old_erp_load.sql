-- 4110 (Siddharth, 2 Jan 2027: bring the old ERP's bookings and BLs into ShippingDesk, year by year).
-- This file holds no data: the repository is public. It makes the tool that loads one financial year of Kinetic from a private
-- file, keeps what was there before, and can put it back. Nothing changes in the company's records until that file is run.
--
--   select public._old_erp_load(<the private file's json>);   one year, all or nothing; says what it did and what it left alone
--   select public._old_erp_undo('26-27');                     puts that year back; stops when people worked on a loaded record since
--
-- The database owner only. Kinetic only. The rules for issuing a BL today (payment, MTO, customer's approval, signature) and the notices to
-- staff, customers and agents are for new work, so they are off for these three tables while a past year is loaded, in the same
-- transaction. The history of changes stays on.

set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4110) then raise exception '4110 has already been run. Nothing was changed.'; end if;
end $g$;

create table public._old_erp_before (
  id bigint generated always as identity primary key,
  fy text not null, tbl text not null, record_id uuid not null, ref text,
  was jsonb, -- null: the row was not there
  now jsonb not null,
  at timestamptz not null default now()
);
create index _old_erp_before_fy on public._old_erp_before (fy, id);
alter table public._old_erp_before enable row level security;
revoke all on public._old_erp_before from public, anon, authenticated;

-- the triggers that stand aside while a year is loaded: all but the history
create function public._old_erp_triggers(p_on boolean) returns void language plpgsql set search_path = public as $f$
declare t record;
begin
  for t in select g.tgrelid::regclass tbl, g.tgname from pg_trigger g
            where g.tgrelid in ('public.bookings'::regclass, 'public.bls'::regclass, 'public.booking_containers'::regclass) and not g.tgisinternal
              and g.tgfoid not in ('public.audit_row_change'::regproc, 'public.money_history_line'::regproc, 'public.tg_kl_bl_cancelled_portal'::regproc)
              and g.tgenabled = case when p_on then 'D' else 'O' end::"char" loop
    execute format('alter table %s %s trigger %I', t.tbl, case when p_on then 'enable' else 'disable' end, t.tgname);
  end loop;
end $f$;

-- changes the named columns of one row and keeps what they were. The row's version goes up by one, so an open screen reloads.
create function public._old_erp_set(p_fy text, p_tbl text, p_id uuid, p_ref text, p_now jsonb) returns void language plpgsql set search_path = public set timezone = 'UTC' as $f$
declare v_was jsonb; v_row jsonb; v_cols text; v_ver boolean := p_tbl in ('bookings', 'bls');
begin
  execute format('select to_jsonb(t) from public.%I t where id = $1 for update', p_tbl) into v_row using p_id;
  select jsonb_object_agg(k, v_row -> k), string_agg(format('%I = r.%I', k, k), ', ') into v_was, v_cols from jsonb_object_keys(p_now) k;
  execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = $2', p_tbl, v_cols || case when v_ver then ', version = coalesce(t.version, 1) + 1' else '' end, p_tbl) using p_now, p_id;
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_tbl) into v_row using p_id;
  insert into public._old_erp_before (fy, tbl, record_id, ref, was, now)
  values (p_fy, p_tbl, p_id, p_ref, v_was, (select jsonb_object_agg(k, v_row -> k) from jsonb_object_keys(p_now) k) || case when v_ver then jsonb_build_object('version', v_row -> 'version') else '{}' end);
end $f$;

create function public._old_erp_add(p_fy text, p_tbl text, p_ref text, p_row jsonb) returns uuid language plpgsql set search_path = public set timezone = 'UTC' as $f$
declare v_id uuid := gen_random_uuid(); v_row jsonb := p_row || jsonb_build_object('id', v_id); v_cols text;
begin
  select string_agg(quote_ident(k), ', ') into v_cols from jsonb_object_keys(v_row) k;
  execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)', p_tbl, v_cols, v_cols, p_tbl) using v_row;
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_tbl) into v_row using v_id;
  insert into public._old_erp_before (fy, tbl, record_id, ref, was, now) values (p_fy, p_tbl, v_id, p_ref, null, v_row);
  return v_id;
end $f$;

-- the sailing of one booking: dates, vessel and voyage go together, in the columns and in the booking's own list of vessels (vessel_legs).
-- Dates that are not the voyage's are marked as the booking's own (4076), so a later save does not take the voyage's again.
create function public._old_erp_sail(p_fy text, p_id uuid, p_ref text, s jsonb, p_new boolean) returns void language plpgsql set search_path = public set timezone = 'UTC' as $f$
declare b public.bookings; v public.vessel_voyages; v_leg jsonb; v_n int; v_voy uuid; v_seen_v uuid[]; v_seen_s uuid[]; v_x uuid; v_now jsonb;
begin
  select * into b from public.bookings where id = p_id for update;
  b.etd := (s ->> 'etd')::timestamptz; b.eta := (s ->> 'eta')::timestamptz; b.shipped_on_board := (s ->> 'shipped_on_board')::date;
  if nullif(s ->> 'vessel', '') is not null then
    b.vessel_name := s ->> 'vessel'; b.voyage_no := s ->> 'voyage'; b.vessel_id := null; b.voyage_id := null; b.vessel_legs := '[]';
    select array_agg(id) into v_seen_v from public.vessel_voyages where tenant_id = b.tenant_id;
    select array_agg(id) into v_seen_s from public.vessels where tenant_id = b.tenant_id;
    v_voy := public.kl_voyage_for(b.tenant_id, null, b.vessel_name, b.voyage_no, b.etd::date, b.eta::date, b.pol, b.pod);
    for v_x in select id from public.vessels where tenant_id = b.tenant_id and id <> all (coalesce(v_seen_s, '{}')) loop
      insert into public._old_erp_before (fy, tbl, record_id, ref, was, now) select p_fy, 'vessels', v_x, p_ref, null, to_jsonb(t) from public.vessels t where t.id = v_x; end loop;
    for v_x in select id from public.vessel_voyages where tenant_id = b.tenant_id and id <> all (coalesce(v_seen_v, '{}')) loop
      insert into public._old_erp_before (fy, tbl, record_id, ref, was, now) select p_fy, 'vessel_voyages', v_x, p_ref, null, to_jsonb(t) from public.vessel_voyages t where t.id = v_x; end loop;
    b.voyage_id := v_voy;
  end if;
  if b.voyage_id is not null then
    select * into v from public.vessel_voyages where id = b.voyage_id;
    b.vessel_id := v.vessel_id::text; b.voyage_no := coalesce(v.voyage, b.voyage_no);
    b.vessel_name := coalesce((select name from public.vessels where id = v.vessel_id), b.vessel_name);
  end if;
  if jsonb_typeof(b.vessel_legs) is distinct from 'array' or jsonb_array_length(b.vessel_legs) = 0 then b.vessel_legs := public.kl_flat_leg(b); end if;
  v_n := jsonb_array_length(b.vessel_legs);
  if v_n > 0 then
    v_leg := b.vessel_legs -> 0;
    v_leg := case when b.etd is null then v_leg - 'etdOrigin' else v_leg || jsonb_build_object('etdOrigin', to_char(b.etd, 'YYYY-MM-DD')) end;
    b.vessel_legs := jsonb_set(b.vessel_legs, '{0}', v_leg);
    v_leg := b.vessel_legs -> (v_n - 1);
    v_leg := case when b.eta is null then v_leg - 'etaDestination' else v_leg || jsonb_build_object('etaDestination', to_char(b.eta, 'YYYY-MM-DD')) end;
    b.vessel_legs := jsonb_set(b.vessel_legs, array[(v_n - 1)::text], v_leg);
    if b.voyage_id is not null and (v.pol_etd, v.pod_eta) is distinct from (b.etd::date, b.eta::date) then
      b.vessel_legs := (select jsonb_agg(x || '{"ownDates": true}' order by n) from jsonb_array_elements(b.vessel_legs) with ordinality e(x, n)); end if;
  end if;
  v_now := (select jsonb_object_agg(k, to_jsonb(b) -> k) from unnest(array['etd', 'eta', 'shipped_on_board', 'vessel_id', 'vessel_name', 'voyage_id', 'voyage_no', 'vessel_legs']) k);
  if p_new then -- part of the row that was just added: nothing to keep apart
    update public.bookings t set (etd, eta, shipped_on_board, vessel_id, vessel_name, voyage_id, voyage_no, vessel_legs) = (b.etd, b.eta, b.shipped_on_board, b.vessel_id, b.vessel_name, b.voyage_id, b.voyage_no, b.vessel_legs) where id = p_id;
    update public._old_erp_before set now = (select to_jsonb(t) from public.bookings t where t.id = p_id) where fy = p_fy and tbl = 'bookings' and record_id = p_id and was is null;
  else perform public._old_erp_set(p_fy, 'bookings', p_id, p_ref, v_now); end if;
end $f$;

-- the containers of a booking in the container register, by the rule of kl_booking_list_to_boxes: an import takes the box over, an export takes a free one
create function public._old_erp_boxes(p_fy text, p_id uuid, p_ref text, p_boxes jsonb) returns jsonb language plpgsql set search_path = public set timezone = 'UTC' as $f$
declare b public.bookings; x jsonb; c public.containers; a record; v_left jsonb := '[]'; v_at timestamptz;
begin
  select * into b from public.bookings where id = p_id;
  for x in select e from jsonb_array_elements(p_boxes) e loop
    select * into c from public.containers where tenant_id = b.tenant_id and upper(container_no) = x ->> 'no';
    if not found then v_left := v_left || jsonb_build_array(jsonb_build_array(p_ref, 'Container ' || (x ->> 'no'), 'is not in the fleet')); continue; end if;
    select k.id, k.booking_id, o.booking_ref into a from public.booking_containers k join public.bookings o on o.id = k.booking_id where k.container_id = c.id and k.released_at is null;
    if found then
      if a.booking_id = p_id then continue; end if;
      if b.direction <> 'Import' then v_left := v_left || jsonb_build_array(jsonb_build_array(p_ref, 'Container ' || (x ->> 'no'), 'is still out on ' || a.booking_ref)); continue; end if;
      perform public._old_erp_set(p_fy, 'booking_containers', a.id, a.booking_ref, jsonb_build_object('released_at', now(), 'release_reason', 'handed_to_import'));
    end if;
    v_at := coalesce(((x ->> 'picked') || 'T06:30:00Z')::timestamptz, now());
    perform public._old_erp_add(p_fy, 'booking_containers', p_ref, jsonb_build_object('tenant_id', b.tenant_id, 'booking_id', p_id, 'container_id', c.id, 'size_group', public.kl_size_group(c.size, c.container_type),
      'seal_no', nullif(x ->> 'seal', ''), 'allocated_at', v_at, 'picked_at', v_at, 'created_at', now()));
    if b.direction = 'Import' then perform public._old_erp_set(p_fy, 'containers', c.id, p_ref, jsonb_build_object('current_booking_id', p_id)); end if;
  end loop;
  return v_left;
end $f$;

create function public._old_erp_load(d jsonb) returns jsonb language plpgsql set search_path = public set timezone = 'UTC' set lock_timeout = '10s' as $f$
declare
  v_fy text := d ->> 'fy'; v_ten uuid := (d ->> 'tenant')::uuid; u jsonb; s jsonb; v_id uuid; v_row jsonb; v_left jsonb := '[]'; v_n jsonb := '{}'; v_bk public.bookings; v_bl uuid; v_x text; i int;
  n_set int := 0; n_sail int := 0; n_new int := 0; n_iss int := 0; n_dr int := 0; n_can int := 0;
begin
  if coalesce(v_fy, '') !~ '^\d\d-\d\d$' then raise exception 'The file names no financial year.'; end if;
  if not public.kl_tenant(v_ten) then raise exception 'This is for Kinetic only.'; end if;
  lock table public.bookings, public.bls, public.booking_containers in share row exclusive mode;
  if exists (select 1 from public._old_erp_before where fy = v_fy) then raise exception 'Year % is loaded already. Nothing was changed.', v_fy; end if;
  -- a number somebody took in the meantime stops everything: it is looked at first
  select string_agg(x, ', ') into v_x from (
    select b.booking_ref x from public.bookings b where b.tenant_id = v_ten and b.booking_ref in (select e ->> 'ref' from jsonb_array_elements(d -> 'new') e)
    union all select g.number from public.kl_numbers_given g where g.tenant_id = v_ten and g.kind = 'booking' and g.number in (select e ->> 'ref' from jsonb_array_elements(d -> 'new') e) and not exists (select 1 from public.bookings b where b.id = g.record_id)
    union all select l.bl_number from public.bls l where l.bl_number in (select e ->> 'no' from jsonb_array_elements(d -> 'bls') e)
    union all select l.bl_number from public.bl_number_register l where l.tenant_id = v_ten and l.bl_number in (select e ->> 'no' from jsonb_array_elements(d -> 'bls') e)) q;
  if v_x is not null then raise exception 'In ShippingDesk already: %. Nothing was changed.', v_x; end if;

  perform public._old_erp_triggers(false);

  -- 1. the bookings that are there: a value is changed only while it is still the one on the list Siddharth approved
  for u in select e from jsonb_array_elements(d -> 'update') e loop
    select id into v_id from public.bookings where tenant_id = v_ten and booking_ref = u ->> 'ref';
    if v_id is null then v_left := v_left || jsonb_build_array(jsonb_build_array(u ->> 'ref', 'Booking', 'is not there')); continue; end if;
    for s in select e from jsonb_array_elements(u -> 'sets') e loop
      select to_jsonb(b) into v_row from public.bookings b where b.id = v_id;
      if exists (select 1 from jsonb_each(s -> 'was') w where coalesce(w.value, 'null') is distinct from coalesce(v_row -> w.key, 'null')) then
        v_left := v_left || jsonb_build_array(jsonb_build_array(u ->> 'ref', s ->> 'what', 'was changed in ShippingDesk since the list')); continue; end if;
      perform public._old_erp_set(v_fy, 'bookings', v_id, u ->> 'ref', s -> 'now'); n_set := n_set + 1;
      if s ->> 'what' = 'Containers' then v_left := v_left || public._old_erp_boxes(v_fy, v_id, u ->> 'ref', u -> 'boxes'); end if;
    end loop;
    if jsonb_typeof(u -> 'sail') = 'object' then
      select to_jsonb(b) into v_row from public.bookings b where b.id = v_id;
      if exists (select 1 from jsonb_each(u -> 'sail' -> 'was') w where w.value is distinct from v_row -> w.key) then
        v_left := v_left || jsonb_build_array(jsonb_build_array(u ->> 'ref', 'Sailing', 'was changed in ShippingDesk since the list'));
      else perform public._old_erp_sail(v_fy, v_id, u ->> 'ref', u -> 'sail', false); n_sail := n_sail + 1; end if;
    end if;
  end loop;

  -- 2. the bookings that are not there
  for u in select e from jsonb_array_elements(d -> 'new') e loop
    v_id := public._old_erp_add(v_fy, 'bookings', u ->> 'ref', jsonb_strip_nulls(u -> 'row') || jsonb_build_object('tenant_id', v_ten));
    insert into public.kl_numbers_given (tenant_id, number, kind, record_id) values (v_ten, u ->> 'ref', 'booking', v_id);
    perform public._old_erp_sail(v_fy, v_id, u ->> 'ref', u -> 'sail', true);
    v_left := v_left || public._old_erp_boxes(v_fy, v_id, u ->> 'ref', u -> 'boxes'); n_new := n_new + 1;
  end loop;

  -- 3. the trial drafts
  for v_x in select jsonb_array_elements_text(d -> 'cancel') loop
    select id into v_bl from public.bls where tenant_id = v_ten and bl_number = v_x and status = 'Draft' and issued_at is null;
    if v_bl is null then v_left := v_left || jsonb_build_array(jsonb_build_array(v_x, 'Trial BL', 'is no longer a draft, left as it is')); continue; end if;
    perform public._old_erp_set(v_fy, 'bls', v_bl, v_x, jsonb_build_object('status', 'Cancelled', 'cancelled_at', now(), 'cancel_reason', 'Trial draft. The BL from the old ERP takes its place.')); n_can := n_can + 1;
  end loop;

  -- 4. the House BLs, with their old number and wording
  for u in select e from jsonb_array_elements(d -> 'bls') e loop
    select * into v_bk from public.bookings where tenant_id = v_ten and booking_ref = u ->> 'ref';
    if v_bk.id is null then raise exception 'BL %: booking % is not there. Nothing was changed.', u ->> 'no', u ->> 'ref'; end if;
    if exists (select 1 from public.bls l where l.booking_id = v_bk.id and l.role = 'House' and l.status <> 'Cancelled' and l.bl_number not in (select e ->> 'no' from jsonb_array_elements(d -> 'bls') e)) then
      v_left := v_left || jsonb_build_array(jsonb_build_array(u ->> 'ref', 'House BL', 'has another live BL made in ShippingDesk beside ' || (u ->> 'no'))); end if;
    v_bl := public._old_erp_add(v_fy, 'bls', u ->> 'ref', jsonb_strip_nulls(jsonb_build_object('tenant_id', v_ten, 'booking_id', v_bk.id, 'role', 'House', 'bl_type', u ->> 'bl_type', 'print_mode', 'Original', 'bl_number', u ->> 'no',
      'lifecycle', case when u ->> 'status' = 'Draft' then 'Draft' else 'Approved' end, 'status', u ->> 'status', 'use_container_sheet', false, 'issued_at', u ->> 'issued_at', 'created_at', u ->> 'created_at', 'created_by', 'Old ERP', 'version', 1)) || jsonb_build_object('current_fields', u -> 'fields'));
    insert into public.bl_number_register (tenant_id, bl_number, booking_id, bl_id, allocated_at, allocated_by) values (v_ten, u ->> 'no', v_bk.id, v_bl, (u ->> 'created_at')::timestamptz, 'Old ERP');
    insert into public.kl_numbers_given (tenant_id, number, kind, record_id) values (v_ten, u ->> 'no', 'house_bl', v_bk.id) on conflict do nothing;
    if u ->> 'status' = 'Draft' then n_dr := n_dr + 1; else n_iss := n_iss + 1; end if;
  end loop;

  -- 5. the running numbers go on after the old ERP's; never back
  for s in select e from jsonb_array_elements(d -> 'counters') e loop
    select last_value into i from public.document_sequences where tenant_id = v_ten and series = s ->> 0 and fy_code = s ->> 1 for update;
    if i is null or i < (s ->> 2)::int then
      insert into public._old_erp_before (fy, tbl, record_id, ref, was, now) values (v_fy, 'document_sequences', v_ten, (s ->> 0) || '/' || (s ->> 1), jsonb_build_object('last_value', i), jsonb_build_object('last_value', (s ->> 2)::int));
      insert into public.document_sequences (tenant_id, series, fy_code, last_value) values (v_ten, s ->> 0, s ->> 1, (s ->> 2)::int) on conflict (tenant_id, series, fy_code) do update set last_value = excluded.last_value;
    end if;
  end loop;

  perform public._old_erp_triggers(true);
  return jsonb_build_object('year', v_fy, 'values set', n_set, 'sailings set', n_sail, 'new bookings', n_new, 'BLs issued', n_iss, 'BLs in draft', n_dr, 'trial drafts cancelled', n_can, 'left alone', v_left);
end $f$;

create function public._old_erp_undo(p_fy text, p_force boolean default false) returns jsonb language plpgsql set search_path = public set timezone = 'UTC' set lock_timeout = '10s' as $f$
declare r record; v_row jsonb; v_now jsonb; v_x text; v_kept jsonb := '[]'; n int := 0;
begin
  lock table public.bookings, public.bls, public.booking_containers in share row exclusive mode;
  if not exists (select 1 from public._old_erp_before where fy = p_fy) then raise exception 'Year % is not loaded.', p_fy; end if;
  -- what people did on a loaded BL or a loaded new booking since
  select string_agg(distinct x, ', ') into v_x from (
    select l.bl_number x from public._old_erp_before b join public.bls l on l.id = b.record_id where b.fy = p_fy and b.tbl = 'bls' and b.was is null and l.version > (b.now ->> 'version')::int
    union all select k.booking_ref from public._old_erp_before b join public.bookings k on k.id = b.record_id where b.fy = p_fy and b.tbl = 'bookings' and b.was is null and k.version > (b.now ->> 'version')::int
    union all select l.bl_number from public._old_erp_before b join public.bls l on l.booking_id = b.record_id where b.fy = p_fy and b.tbl = 'bookings' and b.was is null and not exists (select 1 from public._old_erp_before y where y.fy = p_fy and y.record_id = l.id)) q;
  if v_x is not null and not p_force then raise exception 'People worked on these since the load: %. Nothing was changed. _old_erp_undo(%, true) takes them away all the same.', v_x, quote_literal(p_fy); end if;
  perform public._old_erp_triggers(false);
  for r in select * from public._old_erp_before where fy = p_fy order by id desc loop
    if r.tbl = 'document_sequences' then -- only while nobody took a number since
      update public.document_sequences set last_value = coalesce((r.was ->> 'last_value')::int, 0) where tenant_id = r.record_id and series = split_part(r.ref, '/', 1) and fy_code = split_part(r.ref, '/', 2) and last_value = (r.now ->> 'last_value')::int;
      if not found then v_kept := v_kept || jsonb_build_array(jsonb_build_array(r.ref, 'numbers were taken since, it stays')); end if;
    elsif r.was is null then
      if r.tbl = 'bls' then
        delete from public.bl_number_register where bl_id = r.record_id;
        delete from public.kl_numbers_given g where g.tenant_id = (r.now ->> 'tenant_id')::uuid and g.kind = 'house_bl' and g.number = r.now ->> 'bl_number' and g.given_at >= r.at;
      elsif r.tbl = 'bookings' then delete from public.kl_numbers_given where kind = 'booking' and record_id = r.record_id;
      elsif r.tbl = 'vessel_voyages' and exists (select 1 from public.bookings where voyage_id = r.record_id) then continue;
      elsif r.tbl = 'vessels' and exists (select 1 from public.vessel_voyages where vessel_id = r.record_id) then continue; end if;
      perform set_config('app.master_change_apply', '1', true);
      execute format('delete from public.%I where id = $1', r.tbl) using r.record_id;
      perform set_config('app.master_change_apply', '', true);
    else
      execute format('select to_jsonb(t) from public.%I t where id = $1', r.tbl) into v_row using r.record_id;
      select jsonb_object_agg(w.key, w.value) into v_now from jsonb_each(r.was) w where v_row -> w.key is not distinct from r.now -> w.key;
      if exists (select 1 from jsonb_each(r.was) w where v_row -> w.key is distinct from r.now -> w.key) then
        v_kept := v_kept || jsonb_build_array(jsonb_build_array(r.ref, 'changed since, kept: ' || (select string_agg(w.key, ', ') from jsonb_each(r.was) w where v_row -> w.key is distinct from r.now -> w.key))); end if;
      if v_now is not null then
        execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) x where t.id = $2', r.tbl,
          (select string_agg(format('%I = x.%I', k, k), ', ') from jsonb_object_keys(v_now) k) || case when r.tbl in ('bookings', 'bls') then ', version = coalesce(t.version, 1) + 1' else '' end, r.tbl) using v_now, r.record_id;
      end if;
    end if;
    n := n + 1;
  end loop;
  delete from public._old_erp_before where fy = p_fy;
  perform public._old_erp_triggers(true);
  return jsonb_build_object('year', p_fy, 'put back', n, 'kept', v_kept);
end $f$;

revoke all on function public._old_erp_triggers(boolean), public._old_erp_set(text, text, uuid, text, jsonb), public._old_erp_add(text, text, text, jsonb), public._old_erp_sail(text, uuid, text, jsonb, boolean),
  public._old_erp_boxes(text, uuid, text, jsonb), public._old_erp_load(jsonb), public._old_erp_undo(text, boolean) from public, anon, authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (4110, '(done)', 'select 1');
notify pgrst, 'reload schema';
