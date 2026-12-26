-- A second run stops here and changes nothing; 3561_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3561 and signature = '(done)') then raise exception '3561 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3561 Kinetic NVOCC: one clock for a box, from the dates the team types (F47, F51, F121, F144, D11, D15). Reuses 3140 by hand.
-- Before: MNR read the typed dates (container_activity_marks); the detention board, DO desk, portal and billing read the moves of the Fleet page, of which there
-- are none, so they never started. Now a typed date counts first and a recorded move fills in where nothing is typed, for all of them.
--  * the customer's free days start at the discharge at the port, also when the box goes on to an ICD
--  * the line's (or slot operator's) free days to us are a different number with its own last day; neither is ever copied into the other
--  * 5 and 14 filled in by the New booking form are not taken as confirmed: until a person has checked them nothing is billed and no customer is told
--  * days a box is held by Customs, once an Admin has approved them (at most 60), are left out of the count
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.bookings add column if not exists free_days_checked_at timestamptz, add column if not exists free_days_checked_by text, add column if not exists line_free_days integer check (line_free_days between 0 and 120);
comment on column public.bookings.line_free_days is 'Free days the line or slot operator gives US at destination. Not the customer''s free days (free_days_dest).';
alter table public.container_activity_marks add column if not exists source text, add column if not exists set_by uuid;
comment on column public.container_activity_marks.source is 'Who gave this date (depot, agent, line, customer, gate list). Our own boxes: the date decides detention.';

-- ---------- held by Customs (D15)
create table if not exists public.kl_customs_holds (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), booking_id uuid not null references public.bookings(id) on delete cascade, container_id uuid not null references public.containers(id),
  held_from date not null, held_to date, certificate jsonb, note text, status text not null default 'open' check (status in ('open', 'waiting', 'approved', 'refused', 'removed')),
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text, days_off integer,
  check (held_to is null or held_to >= held_from));
create index if not exists kl_customs_holds_box on public.kl_customs_holds (booking_id, container_id);
alter table public.kl_customs_holds enable row level security;
revoke all on public.kl_customs_holds from public, anon, authenticated;
grant select on public.kl_customs_holds to authenticated;
drop policy if exists kl_customs_holds_read on public.kl_customs_holds;
create policy kl_customs_holds_read on public.kl_customs_holds for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()) and (select public.can_read_nvocc()));
drop trigger if exists kl_customs_holds_audit on public.kl_customs_holds;
create trigger kl_customs_holds_audit after insert or update or delete on public.kl_customs_holds for each row execute function public.audit_row_change();

-- the days left out, oldest first, never more than 60 for one box on one booking
create or replace function public._kl_held_days(p_booking uuid, p_container uuid) returns date[] language sql stable security definer set search_path to 'public' as $function$
  select coalesce(array_agg(d order by d), '{}') from (
    select distinct g::date d from public.kl_customs_holds h cross join lateral generate_series(h.held_from, h.held_to, interval '1 day') g
     where h.booking_id = p_booking and h.container_id = p_container and h.status = 'approved' and h.held_to is not null order by 1 limit 60) x
$function$;
-- days that count from p_start to p_to, both included
create or replace function public._kl_count_days(p_start date, p_to date, p_held date[]) returns integer language sql immutable set search_path to 'public' as $function$
  select case when p_start is null or p_to is null or p_to < p_start then 0 else (p_to - p_start + 1) - (select count(*)::int from unnest(p_held) h where h between p_start and p_to) end
$function$;

-- ---------- the date of a step on a box: typed by the team, else the recorded move
create or replace function public._kl_box_date(p_booking uuid, p_container uuid, p_no text, p_key text) returns date language plpgsql stable security definer set search_path to 'public' as $function$
begin return ( -- plpgsql, so its plan is kept: the clock asks this for every container
  select coalesce(
    (select min(public.kl_local_date(m.completed_at)) from public.container_activity_marks m where m.booking_id = p_booking and m.key = p_key and m.completed_at is not null and upper(btrim(m.container_no)) = upper(btrim(p_no))),
    (select min(public.kl_local_date(e.event_at)) from public.container_events e where e.container_id = p_container and e.booking_id = p_booking and e.cancelled_at is null
       and e.event = case p_key when 'gate_out' then 'gate_out_depot' when 'gate_in' then 'gate_in_port' when 'vessel_sailed' then 'load' when 'discharge' then 'discharge' when 'delivery' then 'gate_out_port' when 'empty_return' then 'gate_in_depot' end)));
end $function$;

-- were the customer's free days of this booking looked at by a person, or agreed for this customer?
create or replace function public._kl_free_days_checked(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select b.free_days_checked_at is not null or exists (select 1 from public.dnd_customer_overrides o where o.tenant_id = b.tenant_id and o.party_id::text = b.booking_party_id and o.direction = b.direction
      and o.approval_id is not null and o.free_days is not null and o.valid_from <= current_date and (o.valid_to is null or o.valid_to >= current_date))
    from public.bookings b where b.id = p_booking
$function$;
revoke all on function public._kl_held_days(uuid, uuid), public._kl_count_days(date, date, date[]), public._kl_box_date(uuid, uuid, text, text), public._kl_free_days_checked(uuid) from public, anon, authenticated;

-- ---------- the clock itself, without the reader's check (for the ERP's own jobs); kl_box_clock below is the door
create or replace function public._kl_box_clock(p_booking uuid)
returns table(container_id uuid, container_no text, size_group text, equipment_class text, clock_start date, clock_end date, days_used integer, free_days integer, waived_days integer, free_left integer, chargeable_days integer, first_charge_date date, tariff_id uuid, slab_base_days integer)
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
declare b record; v_import_start text; v_import_slabs text; v_today date := public.kl_local_date(now()); v_ok boolean;
begin
  select x.id, x.tenant_id, x.direction, x.module, x.eta, x.free_days_origin, x.free_days_dest, x.booking_party_id, x.free_days_checked_at into b from public.bookings x where x.id = p_booking;
  if not found or not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then return; end if;
  v_ok := b.free_days_checked_at is not null;
  v_import_start := coalesce((select s.value #>> '{}' from public.kl_settings s where s.tenant_id = b.tenant_id and s.key = 'import_dnd_start'), 'discharge');
  v_import_slabs := coalesce((select s.value #>> '{}' from public.kl_settings s where s.tenant_id = b.tenant_id and s.key = 'import_slabs_from'), 'standard_free_days');
  return query
  with boxes as (
    select distinct on (bc.container_id) bc.container_id cid, c.container_no cno, bc.size_group sg, public.kl_equipment_class(c.container_type) cls, bc.cro_id
      from public.booking_containers bc join public.containers c on c.id = bc.container_id
     where bc.booking_id = b.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking')
     order by bc.container_id, bc.allocated_at desc),
  ev as (
    select x.*, case when b.direction = 'Export' then public._kl_box_date(b.id, x.cid, x.cno, 'gate_out')
                     else coalesce(public._kl_box_date(b.id, x.cid, x.cno, 'discharge'), public._kl_box_date(b.id, x.cid, x.cno, 'port_in')) end ev_start,
           public._kl_held_days(b.id, x.cid) held
      from boxes x),
  ev2 as (
    select ev.*, (select z.d from (select coalesce(public._kl_box_date(b.id, ev.cid, ev.cno, case when b.direction = 'Export' then 'gate_in' else 'empty_return' end),
        (select public.kl_local_date(min(e.event_at)) from public.container_events e where e.container_id = ev.cid and e.cancelled_at is null
            and e.event = case when b.direction = 'Export' then 'gate_in_port' else 'gate_in_depot' end and public.kl_local_date(e.event_at) >= ev.ev_start)) d) z where z.d >= ev.ev_start) ev_end
      from ev),
  t as (
    select ev2.*, case when b.direction = 'Import' and v_import_start = 'vessel_arrival' and b.eta is not null then public.kl_local_date(b.eta) else ev2.ev_start end st,
      (select dt.id from public.dnd_tariffs dt where dt.tenant_id = b.tenant_id and dt.direction = b.direction and dt.equipment_class = ev2.cls
          and dt.valid_from <= coalesce(ev2.ev_start, v_today) and (dt.valid_to is null or dt.valid_to >= coalesce(ev2.ev_start, v_today)) order by dt.valid_from desc limit 1) tid
    from ev2),
  f as (
    select t.*, (select dt.free_days from public.dnd_tariffs dt where dt.id = t.tid) tariff_fd,
      coalesce(
        (select o.free_days from public.dnd_customer_overrides o where o.tenant_id = b.tenant_id and o.party_id::text = b.booking_party_id and o.direction = b.direction
            and (o.equipment_class is null or o.equipment_class = t.cls) and o.approval_id is not null and o.free_days is not null
            and o.valid_from <= coalesce(t.st, v_today) and (o.valid_to is null or o.valid_to >= coalesce(t.st, v_today)) order by o.valid_from desc limit 1),
        case when b.direction = 'Export' then (select cr.free_days from public.cro_documents cr where cr.id = t.cro_id and cr.voided_at is null and cr.free_days is not null) end,
        case when b.direction = 'Export' then (select cr.free_days from public.cro_documents cr where cr.booking_id = b.id and cr.size_group = t.sg and cr.voided_at is null and cr.free_days is not null order by cr.version desc nulls last limit 1) end,
        -- a zero nobody has checked is "not filled in", not "no free days"
        case when v_ok then case when b.direction = 'Export' then b.free_days_origin else b.free_days_dest end else nullif(case when b.direction = 'Export' then b.free_days_origin else b.free_days_dest end, 0) end,
        (select dt.free_days from public.dnd_tariffs dt where dt.id = t.tid), 0) base_fd,
      coalesce((select sum(w.days) from public.dnd_waivers w where w.booking_id = b.id and w.container_id = t.cid), 0)::int wd
    from t),
  g as (select f.*, (f.base_fd + f.wd) fd, public._kl_count_days(f.st, coalesce(f.ev_end, v_today), f.held) used from f)
  select g.cid, g.cno, g.sg, g.cls, g.st, g.ev_end, g.used::int, g.fd::int, g.wd, greatest(g.fd - g.used, 0)::int, greatest(g.used - g.fd, 0)::int,
         case when g.st is null then null when cardinality(g.held) = 0 then g.st + g.fd
              else (select min(d)::date from generate_series(g.st + g.fd, g.st + g.fd + 61, interval '1 day') d where d::date <> all (g.held) and public._kl_count_days(g.st, d::date, g.held) > g.fd) end,
         g.tid,
         (case when b.direction = 'Import' and v_import_slabs = 'standard_free_days' and g.tariff_fd is not null then least(g.base_fd, g.tariff_fd) else g.base_fd end)::int
    from g;
end $function$;
revoke all on function public._kl_box_clock(uuid) from public, anon, authenticated;

insert into public._functions_before (migration, signature, body) values (3561, 'public.kl_box_clock(uuid)', pg_get_functiondef('public.kl_box_clock(uuid)'::regprocedure)) on conflict do nothing;
create or replace function public.kl_box_clock(p_booking uuid)
returns table(container_id uuid, container_no text, size_group text, equipment_class text, clock_start date, clock_end date, days_used integer, free_days integer, waived_days integer, free_left integer, chargeable_days integer, first_charge_date date, tariff_id uuid, slab_base_days integer)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid;
begin
  select x.tenant_id into v_t from public.bookings x where x.id = p_booking;
  if not found then return; end if;
  if not (v_t = public.auth_tenant_id() and (public.can_read_nvocc() or public.portal_can_see_booking(p_booking))) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select * from public._kl_box_clock(p_booking);
end $function$;

-- ---------- billing counts the same days: a held day costs nothing and does not move the rate on
select pg_temp.swap(3561, 'public.kl_dnd_amount(uuid,uuid,date,date)', 'n int; r numeric; v_is40 boolean;', 'n int; r numeric; v_is40 boolean; v_held date[] := public._kl_held_days(p_booking, p_container); c int;');
select pg_temp.swap(3561, 'public.kl_dnd_amount(uuid,uuid,date,date)', $a$    n := (d - k.clock_start + 1) - k.slab_base_days;$a$, $b$    if d = any (v_held) then d := d + 1; continue; end if;
    c := public._kl_count_days(k.clock_start, d, v_held);
    n := c - k.slab_base_days;$b$);
select pg_temp.swap(3561, 'public.kl_dnd_amount(uuid,uuid,date,date)', 'if (d - k.clock_start + 1) > k.free_days and n >= 1 then', 'if c > k.free_days and n >= 1 then');
select pg_temp.swap(3561, 'public.kl_raise_detention(uuid,uuid,date)', $a$  if k.clock_start is null then raise exception 'The clock has not started for %.', k.container_no; end if;$a$, $b$  if k.clock_start is null then raise exception 'The clock has not started for %.', k.container_no; end if;
  if not public._kl_free_days_checked(p_booking) then raise exception 'The customer''s free days of this booking (%) were filled in by the form and nobody has checked them. Check them on the booking''s Container info first.', k.free_days using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.kl_customs_holds h where h.booking_id = p_booking and h.container_id = p_container and h.status in ('open', 'waiting')) then raise exception '% is marked as held by Customs. An Admin decides on those days first, then the detention can be billed.', k.container_no using errcode = 'restrict_violation'; end if;$b$);
select pg_temp.swap(3561, 'public.kl_raise_detention(uuid,uuid,date)', $a$greatest(0, (v_to - k.clock_start + 1) - k.free_days) - greatest(0, (v_from - k.clock_start) - k.free_days)$a$,
  $b$greatest(0, public._kl_count_days(k.clock_start, v_to, public._kl_held_days(p_booking, p_container)) - k.free_days) - greatest(0, public._kl_count_days(k.clock_start, v_from - 1, public._kl_held_days(p_booking, p_container)) - k.free_days)$b$);
select pg_temp.swap(3561, 'public.kl_dnd_board(boolean)', $a$greatest(0, (v_from - k.clock_start) - k.free_days)$a$, $b$greatest(0, public._kl_count_days(k.clock_start, v_from - 1, public._kl_held_days(r.id, k.container_id)) - k.free_days)$b$);

-- ---------- the person's check of the free days
create or replace function public.kl_free_days_stamp() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.kl_tenant(new.tenant_id) or new.module is distinct from 'nvocc' then return new; end if;
  if tg_op = 'INSERT' then new.free_days_checked_at := null; new.free_days_checked_by := null; return new; end if;
  if coalesce(current_setting('app.kl_free_days', true), '') = '1' then return new; end if;
  if (new.free_days_origin, new.free_days_dest) is distinct from (old.free_days_origin, old.free_days_dest) and auth.uid() is not null then
    new.free_days_checked_at := now(); new.free_days_checked_by := coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff');
  else new.free_days_checked_at := old.free_days_checked_at; new.free_days_checked_by := old.free_days_checked_by; end if;
  return new;
end $function$;
revoke all on function public.kl_free_days_stamp() from public, anon, authenticated;
drop trigger if exists zy_kl_free_days_stamp on public.bookings;
create trigger zy_kl_free_days_stamp before insert or update on public.bookings for each row execute function public.kl_free_days_stamp();

create or replace function public.kl_check_free_days(p_booking uuid, p_customer integer, p_line integer default null) returns void language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() and module = 'nvocc' for update;
  if not found or not public.kl_tenant(b.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or public.can('kb.container.use') and public.can_write_nvocc()) then raise exception 'You do not have access to set free days. Ask an Admin to tick it for you.' using errcode = '42501'; end if;
  if p_customer is null or p_customer not between 0 and 120 or p_line not between 0 and 120 then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if;
  perform set_config('app.kl_free_days', '1', true);
  update public.bookings set free_days_dest = case when b.direction = 'Import' then p_customer else free_days_dest end, free_days_origin = case when b.direction = 'Export' then p_customer else free_days_origin end,
         line_free_days = p_line, free_days_checked_at = now(), free_days_checked_by = coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff') where id = p_booking;
  perform set_config('app.kl_free_days', '', true);
end $function$;
revoke all on function public.kl_check_free_days(uuid, integer, integer) from public, anon;
grant execute on function public.kl_check_free_days(uuid, integer, integer) to authenticated;

-- ---------- customs hold: enter, send, decide, take off
create or replace function public.kl_customs_hold_save(p_id uuid, p_booking uuid, p_container uuid, p_from date, p_to date, p_certificate jsonb default null, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare b record; h public.kl_customs_holds%rowtype; v_id uuid; v_no text; v_me text; v_start date; v_today date := public.kl_local_date(now()); v_send boolean := p_to is not null and p_certificate is not null; u uuid;
begin
  select x.id, x.tenant_id, x.booking_ref, x.direction into b from public.bookings x where x.id = p_booking and x.tenant_id = public.auth_tenant_id() and x.module = 'nvocc';
  if not found or not public.kl_tenant(b.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.can_set_container_dates() then raise exception 'You do not have access to change container dates. Ask an Admin to tick it for you.' using errcode = '42501'; end if;
  select c.container_no into v_no from public.booking_containers bc join public.containers c on c.id = bc.container_id where bc.booking_id = p_booking and bc.container_id = p_container and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking') limit 1;
  if v_no is null then raise exception 'This container is not on the booking.' using errcode = 'no_data_found'; end if;
  if p_from is null then raise exception 'Give the day Customs held the container.' using errcode = 'check_violation'; end if;
  if p_from > v_today or p_to > v_today then raise exception 'A Customs date cannot be in the future.' using errcode = 'check_violation'; end if;
  if p_to < p_from then raise exception 'The release day (%) is before the day it was held (%).', public._day(p_to), public._day(p_from) using errcode = 'check_violation'; end if;
  v_start := case when b.direction = 'Export' then public._kl_box_date(p_booking, p_container, v_no, 'gate_out') else coalesce(public._kl_box_date(p_booking, p_container, v_no, 'discharge'), public._kl_box_date(p_booking, p_container, v_no, 'port_in')) end;
  if p_from < v_start then raise exception 'Customs cannot have held % on %: it was % on %.', v_no, public._day(p_from), case when b.direction = 'Export' then 'picked up' else 'discharged' end, public._day(v_start) using errcode = 'check_violation'; end if;
  if p_certificate is not null and not (jsonb_typeof(p_certificate) = 'object' and p_certificate ->> 'path' like p_booking::text || '/customs/%') then raise exception 'The certificate file is not in this booking''s folder.' using errcode = '42501'; end if;
  if exists (select 1 from public.kl_customs_holds o where o.booking_id = p_booking and o.container_id = p_container and o.id is distinct from p_id and o.status in ('open', 'waiting', 'approved') and daterange(o.held_from, coalesce(o.held_to, 'infinity'::date), '[]') && daterange(p_from, coalesce(p_to, 'infinity'::date), '[]')) then
    raise exception 'These days are already in another Customs hold of %.', v_no using errcode = 'check_violation'; end if;
  v_me := coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff');
  if p_id is null then
    insert into public.kl_customs_holds (tenant_id, booking_id, container_id, held_from, held_to, certificate, note, status, created_by, created_by_name)
    values (b.tenant_id, p_booking, p_container, p_from, p_to, p_certificate, nullif(left(btrim(coalesce(p_note, '')), 300), ''), case when v_send then 'waiting' else 'open' end, auth.uid(), v_me) returning id into v_id;
  else
    select * into h from public.kl_customs_holds where id = p_id and booking_id = p_booking and container_id = p_container for update;
    if not found then raise exception 'That Customs hold does not exist.' using errcode = 'no_data_found'; end if;
    if h.status in ('approved', 'removed') then raise exception 'An Admin has decided on this one. Ask an Admin to take it off first.' using errcode = 'restrict_violation'; end if;
    update public.kl_customs_holds set held_from = p_from, held_to = p_to, certificate = coalesce(p_certificate, h.certificate), note = nullif(left(btrim(coalesce(p_note, '')), 300), ''),
           status = case when p_to is not null and coalesce(p_certificate, h.certificate) is not null then 'waiting' else 'open' end, decided_by = null, decided_by_name = null, decided_at = null, decision_note = null where id = p_id returning id, status = 'waiting' into v_id, v_send;
  end if;
  if v_send then
    for u in select m.user_id from public.memberships m join public.container_notice_people p on p.user_id = m.user_id and p.tenant_id = m.tenant_id and not p.only_late where m.tenant_id = b.tenant_id and m.role = 'admin' and m.user_id is distinct from auth.uid() loop
      perform public.notify_user(b.tenant_id, u, 'approval_waiting', 'Customs hold to approve: ' || b.booking_ref, v_no || ' · ' || public._day(p_from) || ' to ' || public._day(p_to) || ' · by ' || v_me, '/nvocc/' || b.booking_ref || '?tab=container'); end loop;
  end if;
  return v_id;
end $function$;

create or replace function public.kl_customs_hold_decide(p_id uuid, p_yes boolean, p_note text default null) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare h public.kl_customs_holds%rowtype; v_n int := 0;
begin
  if not public.is_admin() then raise exception 'Only an Admin decides whether Customs days come off detention.' using errcode = '42501'; end if;
  select * into h from public.kl_customs_holds where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That Customs hold does not exist.' using errcode = 'no_data_found'; end if;
  if h.status = 'open' then raise exception 'The release day and the Customs certificate are needed first.' using errcode = 'restrict_violation'; end if;
  if h.status <> 'waiting' then raise exception 'This Customs hold is already %.', h.status using errcode = 'restrict_violation'; end if;
  if not p_yes and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say why it is refused.' using errcode = 'check_violation'; end if;
  update public.kl_customs_holds set status = case when p_yes then 'approved' else 'refused' end, decided_by = auth.uid(), decided_by_name = (select name from public.profiles where id = auth.uid()), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
  if p_yes then
    select count(*) into v_n from unnest(public._kl_held_days(h.booking_id, h.container_id)) d where d between h.held_from and h.held_to;
    update public.kl_customs_holds set days_off = v_n where id = p_id;
  end if;
  return v_n;
end $function$;

create or replace function public.kl_customs_hold_remove(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $function$
declare h public.kl_customs_holds%rowtype;
begin
  select * into h from public.kl_customs_holds where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found or h.status = 'removed' then raise exception 'That Customs hold does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or h.status <> 'approved' and public.can_set_container_dates()) then raise exception 'Only an Admin takes off a Customs hold that was approved.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why it is taken off.' using errcode = 'check_violation'; end if;
  update public.kl_customs_holds set status = 'removed', decision_note = btrim(p_reason), decided_by = auth.uid(), decided_by_name = (select name from public.profiles where id = auth.uid()), decided_at = now() where id = p_id;
end $function$;
revoke all on function public.kl_customs_hold_save(uuid, uuid, uuid, date, date, jsonb, text), public.kl_customs_hold_decide(uuid, boolean, text), public.kl_customs_hold_remove(uuid, text) from public, anon;
grant execute on function public.kl_customs_hold_save(uuid, uuid, uuid, date, date, jsonb, text), public.kl_customs_hold_decide(uuid, boolean, text), public.kl_customs_hold_remove(uuid, text) to authenticated;

-- ---------- the customer's portal: no last day is shown before someone has checked the free days
select pg_temp.swap(3561, 'public.kl_customer_box_clock(uuid)', 'k.days_used, k.free_days, k.free_left, k.first_charge_date,', $b$k.days_used, case when z.ok then k.free_days end, case when z.ok then k.free_left end, case when z.ok then k.first_charge_date end,$b$);
select pg_temp.swap(3561, 'public.kl_customer_box_clock(uuid)', 'from public.kl_box_clock(p_booking) k;', 'from public.kl_box_clock(p_booking) k cross join (select public._kl_free_days_checked(p_booking) ok) z;');
select pg_temp.swap(3561, 'public.kl_customer_box_clock(uuid)', 'where s.tariff_id = k.tariff_id', 'where z.ok and s.tariff_id = k.tariff_id');
select pg_temp.swap(3561, 'public.kl_customer_boxes_with_me()', 'k.clock_start, k.free_left, k.first_charge_date', 'k.clock_start, case when z.ok then k.free_left end, case when z.ok then k.first_charge_date end');
select pg_temp.swap(3561, 'public.kl_customer_boxes_with_me()', 'cross join lateral public.kl_box_clock(b.id) k', 'cross join lateral public.kl_box_clock(b.id) k cross join lateral (select public._kl_free_days_checked(b.id) ok) z');

-- the DO desk said a ship had arrived only when a Fleet move was recorded
select pg_temp.swap(3561, 'public.kl_do_board()', $a$select public.kl_local_date(min(e.event_at)) into arrived_at from public.container_events e
     where e.booking_id = r.id and e.event = 'discharge' and e.cancelled_at is null;$a$, $b$select min(coalesce(public._kl_box_date(r.id, c.id, c.container_no, 'discharge'), public._kl_box_date(r.id, c.id, c.container_no, 'port_in'))) into arrived_at
      from public.booking_containers bc join public.containers c on c.id = bc.container_id where bc.booking_id = r.id;$b$);

insert into public._functions_before (migration, signature, body) values (3561, '(done)', 'select 1');
