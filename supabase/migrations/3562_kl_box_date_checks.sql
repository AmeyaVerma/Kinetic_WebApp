-- A second run stops here and changes nothing; 3562_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3562 and signature = '(done)') then raise exception '3562 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3562 Kinetic NVOCC: box dates and step dates that cannot be right are refused, by whom they may be set, and who gave them (F10, F41, F64, F119, F120, F128).
--  * a box moves in one order; a later step can never carry an earlier date. Transhipment lies between sailing and discharge. A step may be left out:
--    an empty can come back with no delivery date, a direct delivery has no CFS dates
--  * done dates are never in the future; a wrong year is refused
--  * Chitra, Dhananjay and the admins set them (the tick "Set container dates on a lifecycle step"); on a closed booking only an Admin
--  * only an Admin closes or reopens a booking, also when somebody writes past the screen
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create or replace function public._kl_box_steps() returns table(dir text, seq integer, key text, label text) language sql immutable set search_path to 'public' as $function$
  values ('Export', 1, 'cro_issued', 'CRO issued'), ('Export', 2, 'gate_out', 'Empty picked up'), ('Export', 3, 'stuffing_done', 'Stuffed'), ('Export', 4, 'gate_in', 'Gated in'), ('Export', 5, 'vessel_load', 'Loaded'), ('Export', 6, 'vessel_sailed', 'Sailed'),
         ('Export', 7, 'tranship', 'Transhipment'), ('Export', 9, 'discharge', 'Discharged'), ('Export', 12, 'delivery', 'Delivered'), ('Export', 13, 'empty_return', 'Empty back'),
         ('Import', 3, 'stuffing_done', 'Stuffed'), ('Import', 5, 'vessel_load', 'Loaded'), ('Import', 6, 'vessel_sailed', 'Sailed'), ('Import', 7, 'tranship', 'Transhipment'), ('Import', 8, 'vessel_arrived', 'Vessel arrived'),
         ('Import', 9, 'discharge', 'Discharged'), ('Import', 9, 'port_in', 'Port in'), ('Import', 10, 'port_out', 'Port out'), ('Import', 11, 'cfs_in', 'CFS in'), ('Import', 12, 'cfs_out', 'CFS out'), ('Import', 12, 'delivery', 'Delivered'),
         ('Import', 13, 'empty_return', 'Empty back'), ('Import', 14, 'survey', 'Survey')
$function$;
revoke all on function public._kl_box_steps() from public, anon, authenticated;

create or replace function public._kl_closed(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.booking_milestones m where m.booking_id = p_booking and m.key = 'lc_close' and m.completed_at is not null)
$function$;
revoke all on function public._kl_closed(uuid) from public, anon, authenticated;

create or replace function public.guard_kl_box_date() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare b record; v_row public.container_activity_marks := coalesce(new, old); v_d date; v_seq int; v_label text; v_today date := public.kl_local_date(now()); r record; v_own boolean;
begin
  if not public.kl_tenant(v_row.tenant_id) then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and (new.completed_at, new.key, new.container_no, new.booking_id) is not distinct from (old.completed_at, old.key, old.container_no, old.booking_id) then return new; end if;
  v_own := auth.uid() is null or pg_trigger_depth() > 1 or coalesce(current_setting('app.kl_eir', true), '') = '1'; -- the ERP itself, or a gate slip (its own right was checked)
  if not v_own and not public.can_set_container_dates() then raise exception 'You do not have access to change container dates. Ask an Admin to tick it for you.' using errcode = '42501'; end if;
  if not v_own and not public.is_admin() and public._kl_closed(v_row.booking_id) then raise exception 'This booking is closed. Only an Admin can change its container dates.' using errcode = 'restrict_violation'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if auth.uid() is not null then new.set_by := auth.uid(); new.marked_by := case when v_own then new.marked_by else coalesce((select p.name from public.profiles p where p.id = auth.uid()), new.marked_by) end; end if;
  if new.completed_at is null then return new; end if;
  select x.direction, x.module into b from public.bookings x where x.id = new.booking_id;
  if b.module is distinct from 'nvocc' then return new; end if;
  v_d := public.kl_local_date(new.completed_at);
  select s.seq, s.label into v_seq, v_label from public._kl_box_steps() s where s.dir = b.direction and s.key = new.key;
  if v_seq is null then return new; end if;
  if v_d > v_today then raise exception '% on % is %. That day has not come yet.', v_label, new.container_no, public._day(v_d) using errcode = 'check_violation'; end if;
  if public._far_date(v_d) then raise exception '% on % is %. Check the year.', v_label, new.container_no, public._day(v_d) using errcode = 'check_violation'; end if;
  select s.label, s.seq, public.kl_local_date(m.completed_at) d into r from public.container_activity_marks m join public._kl_box_steps() s on s.dir = b.direction and s.key = m.key
   where m.booking_id = new.booking_id and m.completed_at is not null and m.key <> new.key and upper(btrim(m.container_no)) = upper(btrim(new.container_no))
     and (s.seq < v_seq and public.kl_local_date(m.completed_at) > v_d or s.seq > v_seq and public.kl_local_date(m.completed_at) < v_d) order by abs(s.seq - v_seq) limit 1;
  if found then
    if r.seq < v_seq then raise exception '% on % is %, before % (%).', v_label, new.container_no, public._day(v_d), r.label, public._day(r.d) using errcode = 'check_violation';
    else raise exception '% on % is %, after % (%). If that date is the wrong one, correct it first.', v_label, new.container_no, public._day(v_d), r.label, public._day(r.d) using errcode = 'check_violation'; end if;
  end if;
  return new;
end $function$;
revoke all on function public.guard_kl_box_date() from public, anon, authenticated;
drop trigger if exists ac_guard_kl_box_date on public.container_activity_marks;
create trigger ac_guard_kl_box_date before insert or update or delete on public.container_activity_marks for each row execute function public.guard_kl_box_date();
select pg_temp.swap(3562, 'public.kl_gate_eir_save(uuid,uuid,text,timestamp with time zone,uuid,uuid,text,text,text,text,jsonb,jsonb)', $a$      insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, marked_by)
      values (v_ten, p_booking, v_key, v_no, p_gate_at, public.kl_mnr_me() || ' (gate EIR)')$a$, $b$      perform set_config('app.kl_eir', '1', true); -- 3562
      insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, marked_by, source)
      values (v_ten, p_booking, v_key, v_no, p_gate_at, public.kl_mnr_me() || ' (gate EIR)', 'Gate slip')$b$);
select pg_temp.swap(3562, 'public.kl_gate_eir_save(uuid,uuid,text,timestamp with time zone,uuid,uuid,text,text,text,text,jsonb,jsonb)', $a$        where public.container_activity_marks.completed_at is null;$a$, $b$        where public.container_activity_marks.completed_at is null;
      perform set_config('app.kl_eir', '', true);$b$);

-- one date on many boxes, or each its own (the pasted gate list), all or nothing. "old" is what the person saw: somebody else's newer date is never lost.
create or replace function public.kl_set_box_dates(p_booking uuid, p_key text, p_rows jsonb, p_source text default null) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare b record; r record; v_no text; v_was date; n int := 0; v_err text[] := '{}'; v_me text;
begin
  select x.id, x.tenant_id, x.direction into b from public.bookings x where x.id = p_booking and x.tenant_id = public.auth_tenant_id() and x.module = 'nvocc';
  if not found or not public.kl_tenant(b.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.can_write_nvocc() then raise exception 'You do not have access to change this booking.' using errcode = '42501'; end if;
  if not exists (select 1 from public._kl_box_steps() s where s.dir = b.direction and s.key = p_key) then raise exception 'There is no such container step.' using errcode = 'check_violation'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Choose at least one container.' using errcode = 'check_violation'; end if;
  select p.name into v_me from public.profiles p where p.id = auth.uid();
  for r in select upper(regexp_replace(x ->> 'no', '\s', '', 'g')) no, nullif(x ->> 'd', '')::date d, x ? 'old' seen, nullif(x ->> 'old', '')::date old from jsonb_array_elements(p_rows) x loop
    select c.container_no into v_no from public.booking_containers bc join public.containers c on c.id = bc.container_id where bc.booking_id = p_booking and upper(btrim(c.container_no)) = r.no and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking') limit 1;
    if v_no is null and not exists (select 1 from public.bookings x where x.id = p_booking and r.no = any (select upper(btrim(q)) from unnest(x.container_nos) q)) then v_err := v_err || (r.no || ' is not on this booking'); continue; end if;
    v_no := coalesce(v_no, r.no);
    select public.kl_local_date(m.completed_at) into v_was from public.container_activity_marks m where m.booking_id = p_booking and m.key = p_key and upper(btrim(m.container_no)) = r.no for update;
    if r.seen and v_was is distinct from r.old then v_err := v_err || (r.no || ': somebody has just changed this date to ' || coalesce(public._day(v_was), 'blank')); continue; end if;
    begin
      insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, marked_by, source) values (b.tenant_id, p_booking, p_key, upper(btrim(v_no)), public._kl_noon_ist(r.d), v_me, nullif(left(btrim(coalesce(p_source, '')), 40), ''))
      on conflict (booking_id, key, container_no) do update set completed_at = excluded.completed_at, marked_by = excluded.marked_by, source = excluded.source
        where public.kl_local_date(container_activity_marks.completed_at) is not distinct from v_was;
      if found then n := n + 1; else v_err := v_err || (r.no || ': somebody has just changed this date'); end if;  -- two people in the same second
    exception when check_violation then v_err := v_err || rtrim(sqlerrm, '.'); end;
  end loop;
  if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err[1:3], '; ') || case when cardinality(v_err) > 3 then format('; and %s more', cardinality(v_err) - 3) else '' end || '. Nothing was saved.' using errcode = 'check_violation'; end if;
  return n;
end $function$;
revoke all on function public.kl_set_box_dates(uuid, text, jsonb, text) from public, anon;
grant execute on function public.kl_set_box_dates(uuid, text, jsonb, text) to authenticated;

-- ---------- the booking's own steps: BL and DO in their order, no day that has not come, and closing by an Admin only
create or replace function public.guard_kl_step_date() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid; v_mod text; v_d date; v_o date; v_today date := public.kl_local_date(now()); v_name text; r record;
begin
  select x.tenant_id, x.module into v_ten, v_mod from public.bookings x where x.id = (case when tg_op = 'DELETE' then old.booking_id else new.booking_id end);
  if v_mod is distinct from 'nvocc' or not public.kl_tenant(v_ten) then return coalesce(new, old); end if;
  if (case when tg_op = 'DELETE' then old.key else new.key end) = 'lc_close' and auth.uid() is not null and not public.is_admin() then raise exception 'Only an Admin closes or reopens a booking.' using errcode = '42501'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.completed_at is null or tg_op = 'UPDATE' and new.completed_at is not distinct from old.completed_at then return new; end if;
  if new.key !~ '^lc_' then return new; end if;
  v_d := public.kl_local_date(new.completed_at);
  if v_d > v_today then raise exception 'This step cannot be done on %, because that day has not come yet.', public._day(v_d) using errcode = 'check_violation'; end if;
  if public._far_date(v_d) then raise exception '% is years away. Check the year.', public._day(v_d) using errcode = 'check_violation'; end if;
  for r in select * from (values ('lc_hbl_draft_approved', 'lc_hbl_draft_sent', 'The House BL draft was sent', 'approved'), ('lc_hbl_released', 'lc_hbl_draft_approved', 'The House BL draft was approved', 'released'),
      ('lc_hbl_surrendered', 'lc_hbl_draft_approved', 'The House BL draft was approved', 'surrendered'), ('lc_do_released', 'lc_hbl_issued', 'The House BL was issued', 'released'), ('lc_do_released', 'lc_obl_received', 'The original BL came back', 'released')) v(k, before_k, what, did) where v.k = new.key or v.before_k = new.key loop
    select public.kl_local_date(m.completed_at) into v_o from public.booking_milestones m where m.booking_id = new.booking_id and m.key = case when r.k = new.key then r.before_k else r.k end and m.completed_at is not null;
    if r.k = new.key and v_d < v_o then raise exception '% on %, so this cannot be done on %.', r.what, public._day(v_o), public._day(v_d) using errcode = 'check_violation'; end if;
    if r.before_k = new.key and v_d > v_o then raise exception 'It was % on % already, so this was done that day or earlier.', r.did, public._day(v_o) using errcode = 'check_violation'; end if;
  end loop;
  if new.key = 'lc_do_released' then
    select max(public.kl_local_date(m.completed_at)) into v_o from public.container_activity_marks m where m.booking_id = new.booking_id and m.key = 'vessel_sailed';
    if v_d < v_o then raise exception 'The DO cannot be released on %: the ship sailed on %.', public._day(v_d), public._day(v_o) using errcode = 'check_violation'; end if;
  end if;
  return new;
end $function$;
revoke all on function public.guard_kl_step_date() from public, anon, authenticated;
drop trigger if exists ac_guard_kl_step_date on public.booking_milestones;
create trigger ac_guard_kl_step_date before insert or update or delete on public.booking_milestones for each row execute function public.guard_kl_step_date();

-- the status word of an NVOCC booking changes only through Hold and Resume (F10); weights: net never above gross (F64)
create or replace function public.guard_kl_booking_values() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare x jsonb; g numeric; n numeric;
begin
  if not public.kl_tenant(new.tenant_id) or new.module is distinct from 'nvocc' then return new; end if;
  if tg_op = 'UPDATE' and new.workflow_status is distinct from old.workflow_status and auth.uid() is not null and not public.is_admin() and new.workflow_status <> 'Hold' and old.workflow_status <> 'Hold' then
    raise exception 'The status of a booking follows its steps and dates. It cannot be typed.' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and new.booking_ref is distinct from old.booking_ref and auth.uid() is not null then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
  if not public._kl_feature(new.tenant_id, 'weights') then return new; end if;
  if new.net_weight_kg > new.gross_weight_kg and new.gross_weight_kg > 0 and (tg_op = 'INSERT' or (new.net_weight_kg, new.gross_weight_kg) is distinct from (old.net_weight_kg, old.gross_weight_kg)) then
    raise exception 'The net weight (% kg) cannot be more than the gross weight (% kg).', trim(to_char(new.net_weight_kg, 'FM999999990.###'), '.'), trim(to_char(new.gross_weight_kg, 'FM999999990.###'), '.') using errcode = 'check_violation'; end if;
  if jsonb_typeof(new.container_details) = 'array' and (tg_op = 'INSERT' or new.container_details is distinct from old.container_details) then
    for x in select e from jsonb_array_elements(new.container_details) e loop
      n := public._kg(x ->> 'netWeight'); g := public._kg(x ->> 'grossWeight');
      if n > g and g > 0 and (tg_op = 'INSERT' or jsonb_typeof(old.container_details) is distinct from 'array' or not exists (select 1 from jsonb_array_elements(old.container_details) o where o ->> 'containerNo' = x ->> 'containerNo' and o ->> 'netWeight' = x ->> 'netWeight' and o ->> 'grossWeight' = x ->> 'grossWeight')) then
        raise exception 'Container %: the net weight (%) cannot be more than the gross weight (%).', coalesce(nullif(x ->> 'containerNo', ''), 'without a number'), x ->> 'netWeight', x ->> 'grossWeight' using errcode = 'check_violation'; end if;
    end loop;
  end if;
  return new;
end $function$;
revoke all on function public.guard_kl_booking_values() from public, anon, authenticated;
drop trigger if exists ac_guard_kl_booking_values on public.bookings;
create trigger ac_guard_kl_booking_values before insert or update on public.bookings for each row execute function public.guard_kl_booking_values();

-- do the containers add up to the booking? (the BL maker and the checklist ask this before a BL is issued); null = nothing to say
create or replace function public.kl_weight_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare b record; v_n int; v_have int; v_sum numeric; v_all int;
begin
  select * into b from public.bookings x where x.id = p_booking and x.tenant_id = public.auth_tenant_id();
  if not found or not public.can_read_nvocc() or jsonb_typeof(b.container_details) is distinct from 'array' then return null; end if;
  select count(*), count(g) filter (where g > 0), coalesce(sum(g), 0) into v_n, v_have, v_sum from (select public._kg(e ->> 'grossWeight') g from jsonb_array_elements(b.container_details) e where coalesce(btrim(e ->> 'containerNo'), '') <> '') q;
  v_all := greatest(v_n, b.container_qty);
  if v_have = 0 or v_have < v_all then return null; end if; -- not all filled: the booking's own figure stands
  if abs(v_sum - b.gross_weight_kg) > 1 then return format('The containers add up to %s kg, but the booking says %s kg gross.', trim(to_char(v_sum, 'FM999999990.###'), '.'), trim(to_char(b.gross_weight_kg, 'FM999999990.###'), '.')); end if;
  return null;
end $function$;
revoke all on function public.kl_weight_problem(uuid) from public, anon;
grant execute on function public.kl_weight_problem(uuid) to authenticated;

-- The House BL number itself is refused in one place only, 3525; here the list of numbers given is kept, and 3525 reads it too.
-- ---------- numbers are never used twice (D16): every booking and House BL number that was ever given stays here, also when its BL is cancelled
create table if not exists public.kl_numbers_given (tenant_id uuid not null references public.tenants(id), number text not null, kind text not null check (kind in ('booking', 'house_bl')), record_id uuid not null, given_at timestamptz not null default now(), primary key (tenant_id, kind, number));
alter table public.kl_numbers_given enable row level security;
revoke all on public.kl_numbers_given from public, anon, authenticated;
insert into public.kl_numbers_given (tenant_id, number, kind, record_id, given_at) select b.tenant_id, upper(btrim(b.booking_ref)), 'booking', b.id, b.created_at from public.bookings b where public.kl_tenant(b.tenant_id) and b.module = 'nvocc' on conflict do nothing;
insert into public.kl_numbers_given (tenant_id, number, kind, record_id, given_at) select l.tenant_id, upper(btrim(l.bl_number)), 'house_bl', l.booking_id, min(l.created_at) from public.bls l where public.kl_tenant(l.tenant_id) and l.role = 'House' and coalesce(btrim(l.bl_number), '') <> '' group by 1, 2, 4 on conflict do nothing;
create or replace function public.kl_number_once() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_no text; v_kind text; v_id uuid; v_was uuid;
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_table_name = 'bookings' then
    if new.module is distinct from 'nvocc' then return new; end if;
    v_no := upper(btrim(coalesce(new.booking_ref, ''))); v_kind := 'booking'; v_id := new.id;
  else
    if new.role is distinct from 'House' then return new; end if;
    v_no := upper(btrim(coalesce(new.bl_number, ''))); v_kind := 'house_bl'; v_id := new.booking_id; -- a new version or a switch BL on the same booking keeps its number
  end if;
  if v_no = '' then return new; end if;
  select g.record_id into v_was from public.kl_numbers_given g where g.tenant_id = new.tenant_id and g.kind = v_kind and g.number = v_no;
  if found and v_was is distinct from v_id and v_kind = 'booking' then raise exception 'Number % was used before. A booking number is never used again.', v_no using errcode = 'unique_violation'; end if;
  if not found then insert into public.kl_numbers_given (tenant_id, number, kind, record_id) values (new.tenant_id, v_no, v_kind, v_id) on conflict do nothing; end if;
  return new;
end $function$;
revoke all on function public.kl_number_once() from public, anon, authenticated;
drop trigger if exists zz_kl_number_once on public.bookings;
create trigger zz_kl_number_once before insert or update of booking_ref on public.bookings for each row execute function public.kl_number_once();
drop trigger if exists zz_kl_number_once on public.bls;
create trigger zz_kl_number_once before insert or update of bl_number, role on public.bls for each row execute function public.kl_number_once();
-- 3525 asks this list as well: a number a BL carried once stays used after the BL got another number
select pg_temp.swap(3562, 'public._kl_hbl_used_on(uuid,text[],uuid,uuid)', $a$ && p_nos) x limit 1$a$, $b$ && p_nos
    union all select b.booking_ref from public.kl_numbers_given g join public.bookings b on b.id = g.record_id where g.tenant_id = p_tenant and g.kind = 'house_bl' and g.record_id is distinct from p_booking and public._no_list(g.number) && p_nos) x limit 1$b$);

insert into public._functions_before (migration, signature, body) values (3562, '(done)', 'select 1');
