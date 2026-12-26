-- A second run stops here and changes nothing; 3571_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3571 and signature = '(done)') then raise exception '3571 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3571 Kinetic NVOCC: the standard free days, kept in one place, by container type and origin port (owner, 26 Dec). Three clocks, never mixed:
--   p  empty picked up until gated in (exports)          5 days, every container type; after that our container detention starts. Our own containers only
--   o  after gate-in, at the origin port                 20' dry: Nhava Sheva 5, Mundra 2. 40' reefer: Nhava Sheva 2, Mundra 2
--   t  after discharge, at destination                   20' dry 14. 40' reefer 5
-- Anything he has not given (40' dry, 20' reefer, special types, other origin ports) is "not set", never copied from another type or port.
--  * Admins change a standard, with a from-date. A booking takes the standard of its booking date, by its own types and origin port, and each number can be typed over.
--    A standard, a typed number and an agreed one count as confirmed.
--  * bookings.free_days holds the numbers by type: {"20 dry": {"label", "p": {"d": 5, "s": "standard"}, "o": ..., "t": ...}}; s = standard, typed, agreed, none (not set), form (old, not checked)
--  * Bookings made before this keep what they hold (free_days is null) until somebody confirms or types a number. None is changed here.
--  * free_days_origin and free_days_dest follow the first type, for the screens and papers that read one number (0 = not set)
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table if not exists public.kl_free_day_standards (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), clock text not null check (clock in ('p', 'o', 't')),
  box_group text, port text, days integer check (days between 0 and 120), valid_from date not null, set_by uuid default auth.uid(), set_by_name text, set_at timestamptz not null default now());
comment on table public.kl_free_day_standards is 'Standard free days. box_group null = every container type; port null = every port; days null = no standard from that date. The newest valid_from on or before the booking date counts.';
create unique index if not exists kl_free_day_standards_one on public.kl_free_day_standards (tenant_id, clock, coalesce(box_group, ''), coalesce(port, ''), valid_from);
alter table public.kl_free_day_standards enable row level security;
revoke all on public.kl_free_day_standards from public, anon, authenticated;
drop trigger if exists kl_free_day_standards_audit on public.kl_free_day_standards;
create trigger kl_free_day_standards_audit after insert or update or delete on public.kl_free_day_standards for each row execute function public.audit_row_change();
insert into public.kl_free_day_standards (tenant_id, clock, box_group, port, days, valid_from, set_by_name)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, v.c, v.g, v.p, v.d, date '2026-01-01', 'Siddharth' from (values
  ('p', null, null, 5), ('o', '20 dry', 'NHAVA SHEVA', 5), ('o', '20 dry', 'MUNDRA', 2), ('t', '20 dry', null, 14),
  ('o', '40 reefer', 'NHAVA SHEVA', 2), ('o', '40 reefer', 'MUNDRA', 2), ('t', '40 reefer', null, 5)) v(c, g, p, d)
 where exists (select 1 from public.tenants t where t.id = '346b813c-572d-487a-ba55-e800f04753fd') on conflict do nothing;
alter table public.bookings add column if not exists free_days jsonb;
comment on column public.bookings.free_days is 'Free days by container type (Kinetic NVOCC, SQL 3571). Written only by the ERP; null on bookings made before 26 Dec 2026 that nobody has confirmed.';

-- (plpgsql, so its plan is kept: the clock asks this for every container)
-- size and kind of a container type, from the ERP's container type list ("20 dry", "40 reefer"). A type that is not on the list stands for itself and has no standard
create or replace function public._kl_box_group(p_tenant uuid, p_type text) returns text language plpgsql stable security definer set search_path to 'public' as $function$
begin return (
  with q as (select upper(regexp_replace(coalesce(p_type, ''), '[^A-Za-z0-9]', '', 'g')) t),
  k as (select t, 1 o from q where t <> '' union all select public.kl_size_group(substring(t from '^\d\d'), substring(t from '^\d\d(.*)$')), 2 from q where t ~ '^\d\d[A-Z]*$')
  select coalesce((select c.size_ft || ' ' || lower(btrim(c.category)) from k join public.container_types c on c.tenant_id = p_tenant and c.size_ft is not null
      and (upper(regexp_replace(c.name, '[^A-Za-z0-9]', '', 'g')) = k.t or upper(c.iso_code) = k.t or exists (select 1 from unnest(c.aliases) a where upper(regexp_replace(a, '[^A-Za-z0-9]', '', 'g')) = k.t))
      order by k.o, c.active desc limit 1), (select nullif(lower(t), '') from q)));
end $function$;
create or replace function public._kl_group_label(p_group text) returns text language sql immutable set search_path to 'public' as $function$
  select case when p_group ~ '^\d\d ' then regexp_replace(p_group, '^(\d\d) ', '\1'' ') else upper(p_group) end
$function$;
create or replace function public._kl_port_key(p_port text) returns text language sql immutable set search_path to 'public' as $function$
  select case when p_port ~* 'nhava\s*sheva|jawaharlal\s*nehru|\mjnpt\M|\minnsa\M' then 'NHAVA SHEVA' when p_port ~* '\mmundra\M|\minmun\M' then 'MUNDRA' else nullif(upper(regexp_replace(btrim(p_port), '\s+', ' ', 'g')), '') end
$function$;
create or replace function public._kl_free_standard(p_tenant uuid, p_clock text, p_group text, p_port text, p_on date) returns integer language sql stable security definer set search_path to 'public' as $function$
  select s.days from public.kl_free_day_standards s where s.tenant_id = p_tenant and s.clock = p_clock and (s.box_group is null or s.box_group = p_group) and (s.port is null or s.port = public._kl_port_key(p_port)) and s.valid_from <= p_on
   order by (s.box_group is not null)::int + (s.port is not null)::int desc, s.valid_from desc limit 1
$function$;
-- the container types of a booking: its container rows, the containers given to it, else the type typed on it. The first is the main one
create or replace function public._kl_free_groups(b public.bookings) returns table(g text, n integer, o integer) language sql stable security definer set search_path to 'public' as $function$
  with a as (select nullif(btrim(e.x ->> 'containerType'), '') t, e.i::int i from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]' end) with ordinality e(x, i)),
  c as (select bc.size_group t, 100000 + (row_number() over (order by bc.allocated_at, bc.id))::int i from public.booking_containers bc where bc.booking_id = b.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking')),
  u as (select t, i, 1 k from a where t is not null union all select t, i, 2 from c where t is not null),
  v as (select public._kl_box_group(b.tenant_id, u.t) g, count(*) filter (where k = 1)::int n1, count(*) filter (where k = 2)::int n2, min(i) i from u group by 1)
  select v.g, greatest(v.n1, v.n2), v.i from v where v.g is not null
  union all select x.g, coalesce(b.container_qty, 0), 1 from (select public._kl_box_group(b.tenant_id, b.container_type) g) x where x.g is not null and not exists (select 1 from v where v.g is not null)
$function$;

-- the numbers of a booking by type; what a person typed stays, the rest is worked out again
create or replace function public._kl_free_build(b public.bookings, p_prev jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare r record; c text; v jsonb := '{}'; x jsonb; e jsonb; d int; v_on date := coalesce(b.booking_date::date, public.kl_local_date(now()));
begin
  for r in select * from public._kl_free_groups(b) order by o loop
    x := jsonb_build_object('label', public._kl_group_label(r.g), 'o_', r.o, 'n', r.n);
    foreach c in array array['p', 'o', 't'] loop
      continue when c = 'p' and b.direction is distinct from 'Export';
      e := p_prev -> r.g -> c;
      if e ->> 's' in ('typed', 'form') then x := x || jsonb_build_object(c, e); continue; end if;
      d := null;
      if c = (case when b.direction = 'Export' then 'p' else 't' end) then
        select a.free_days into d from public.dnd_customer_overrides a where a.tenant_id = b.tenant_id and a.party_id::text = b.booking_party_id and a.direction = b.direction and a.approval_id is not null and a.free_days is not null
           and (a.equipment_class is null or a.equipment_class = case when r.g ~ 'reefer|open top|flat rack|platform|tank' then 'special' else 'standard' end) and a.valid_from <= v_on and (a.valid_to is null or a.valid_to >= v_on) order by a.valid_from desc limit 1;
      end if;
      if d is not null then x := x || jsonb_build_object(c, jsonb_build_object('d', d, 's', 'agreed')); continue; end if;
      d := public._kl_free_standard(b.tenant_id, c, r.g, b.pol, v_on);
      x := x || jsonb_build_object(c, jsonb_build_object('d', d, 's', case when d is null then 'none' else 'standard' end));
    end loop;
    v := v || jsonb_build_object(r.g, x);
  end loop;
  return v;
end $function$;
create or replace function public._kl_free_lead(p jsonb, p_clock text) returns integer language sql immutable set search_path to 'public' as $function$
  select coalesce((select (e.value -> p_clock ->> 'd')::int from jsonb_each(coalesce(p, '{}')) e order by (e.value ->> 'o_')::int limit 1), 0)
$function$;

-- one number, and where it comes from. An old booking: the CRO or the booking's own number, as before, and "form" until a person has checked it
create or replace function public._kl_free_days(p_booking uuid, p_group text, p_clock text, out days integer, out src text, out by_name text) language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; e jsonb;
begin
  select * into b from public.bookings where id = p_booking;
  if b.free_days is not null then
    e := b.free_days -> p_group -> p_clock;
    if e is null then days := public._kl_free_standard(b.tenant_id, p_clock, p_group, b.pol, coalesce(b.booking_date::date, public.kl_local_date(now()))); src := case when days is null then 'none' else 'standard' end; return; end if;
    days := (e ->> 'd')::int; src := e ->> 's'; by_name := e ->> 'by'; return;
  end if;
  if p_clock = (case when b.direction = 'Export' then 'p' else 't' end) then
    select o.free_days into days from public.dnd_customer_overrides o where o.tenant_id = b.tenant_id and o.party_id::text = b.booking_party_id and o.direction = b.direction and o.approval_id is not null and o.free_days is not null
       and (o.equipment_class is null or o.equipment_class = case when p_group ~ 'reefer|open top|flat rack|platform|tank' then 'special' else 'standard' end) and o.valid_from <= current_date and (o.valid_to is null or o.valid_to >= current_date) order by o.valid_from desc limit 1;
    if days is not null then src := 'agreed'; return; end if;
  end if;
  src := case when b.free_days_checked_at is null then 'form' else 'checked' end; by_name := b.free_days_checked_by;
  if p_clock = 'p' then select c.free_days into days from public.cro_documents c where c.booking_id = b.id and public._kl_box_group(b.tenant_id, c.size_group) = p_group and c.voided_at is null and c.free_days is not null order by c.version desc nulls last limit 1; end if;
  days := coalesce(days, case when p_clock = 't' then b.free_days_dest else b.free_days_origin end);
  if days = 0 and src = 'form' then days := null; src := 'none'; end if; -- a zero nobody has checked is "not filled in"
end $function$;
create or replace function public._kl_free_ok(p_booking uuid, p_container uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select z.src not in ('form', 'none') from public.bookings b join public.booking_containers bc on bc.booking_id = b.id and bc.container_id = p_container cross join lateral public._kl_free_days(b.id, public._kl_box_group(b.tenant_id, bc.size_group), case when b.direction = 'Export' then 'p' else 't' end) z
    where b.id = p_booking order by bc.allocated_at desc limit 1), false)
$function$;
revoke all on function public._kl_box_group(uuid, text), public._kl_group_label(text), public._kl_port_key(text), public._kl_free_standard(uuid, text, text, text, date), public._kl_free_groups(public.bookings), public._kl_free_build(public.bookings, jsonb), public._kl_free_lead(jsonb, text),
  public._kl_free_days(uuid, text, text), public._kl_free_ok(uuid, uuid) from public, anon, authenticated;

-- ---------- a new booking is filled by itself; a change of port, date or types works the untyped numbers out again
insert into public._functions_before (migration, signature, body) values (3571, 'public.kl_free_days_stamp()', pg_get_functiondef('public.kl_free_days_stamp()'::regprocedure)) on conflict do nothing;
create or replace function public.kl_free_days_stamp() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_me text; k text; c text; v_prev jsonb;
begin
  if not public.kl_tenant(new.tenant_id) or new.module is distinct from 'nvocc' then return new; end if;
  if tg_op = 'INSERT' then
    new.free_days_checked_at := null; new.free_days_checked_by := null;
    new.free_days := public._kl_free_build(new, '{}');
  elsif coalesce(current_setting('app.kl_free_days', true), '') = '1' then null;
  else
    new.free_days := old.free_days; new.line_free_days := old.line_free_days; new.free_days_checked_at := old.free_days_checked_at; new.free_days_checked_by := old.free_days_checked_by;
    v_me := coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff');
    if new.free_days is null then
      if (new.free_days_origin, new.free_days_dest) is distinct from (old.free_days_origin, old.free_days_dest) and auth.uid() is not null then new.free_days_checked_at := now(); new.free_days_checked_by := v_me; end if;
      return new;
    end if;
    -- one number typed past the screen: it is meant for every type
    v_prev := new.free_days;
    foreach c in array array['o', 't'] loop
      continue when auth.uid() is null or case c when 'o' then new.free_days_origin is not distinct from old.free_days_origin else new.free_days_dest is not distinct from old.free_days_dest end;
      for k in select jsonb_object_keys(v_prev) loop v_prev := jsonb_set(v_prev, array[k, c], jsonb_build_object('d', case c when 'o' then new.free_days_origin else new.free_days_dest end, 's', 'typed', 'by', v_me, 'on', public.kl_local_date(now()))); end loop;
    end loop;
    if v_prev = new.free_days and (new.pol, new.direction, new.booking_date, new.container_type, new.booking_party_id, new.container_details) is not distinct from (old.pol, old.direction, old.booking_date, old.container_type, old.booking_party_id, old.container_details) then return new; end if;
    new.free_days := public._kl_free_build(new, v_prev);
  end if;
  if new.free_days is not null then new.free_days_origin := public._kl_free_lead(new.free_days, 'o'); new.free_days_dest := public._kl_free_lead(new.free_days, 't'); end if;
  return new;
end $function$;
-- a container of another type is given to the booking, or the customer gets agreed free days
create or replace function public.kl_free_days_follow() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; v jsonb;
begin
  if not public.kl_tenant(new.tenant_id) then return null; end if;
  for b in select x.* from public.bookings x where x.tenant_id = new.tenant_id and x.module = 'nvocc' and x.free_days is not null
      and (tg_table_name = 'booking_containers' and x.id = (to_jsonb(new) ->> 'booking_id')::uuid or tg_table_name = 'dnd_customer_overrides' and x.booking_party_id = to_jsonb(new) ->> 'party_id' and x.direction = to_jsonb(new) ->> 'direction' and not public._kl_closed(x.id)) loop
    v := public._kl_free_build(b, b.free_days);
    continue when v = b.free_days;
    perform set_config('app.kl_free_days', '1', true);
    update public.bookings set free_days = v where id = b.id;
    perform set_config('app.kl_free_days', '', true);
  end loop;
  return null;
end $function$;
revoke all on function public.kl_free_days_stamp(), public.kl_free_days_follow() from public, anon, authenticated;
drop trigger if exists zz_kl_free_days_follow on public.booking_containers;
create trigger zz_kl_free_days_follow after insert on public.booking_containers for each row execute function public.kl_free_days_follow();
drop trigger if exists zz_kl_free_days_follow on public.dnd_customer_overrides;
create trigger zz_kl_free_days_follow after insert or update on public.dnd_customer_overrides for each row execute function public.kl_free_days_follow();

-- ---------- read, type over, back to the standard
create or replace function public._kl_free_view(b public.bookings) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select jsonb_build_object('direction', b.direction, 'pol', b.pol, 'old', b.free_days is null, 'line', b.line_free_days, 'rows', coalesce((select jsonb_agg(jsonb_build_object('key', g.g, 'label', public._kl_group_label(g.g), 'n', g.n)
      || (select jsonb_object_agg(c, jsonb_build_object('d', z.days, 's', z.src, 'by', z.by_name)) from unnest(array['p', 'o', 't']) c cross join lateral public._kl_free_days(b.id, g.g, c) z where c <> 'p' or b.direction = 'Export') order by g.o) from public._kl_free_groups(b) g), '[]'))
$function$;
create or replace function public.kl_free_days(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() and module = 'nvocc';
  if not found or not public.is_staff() or not (public.can_read_nvocc() or public.can('kl.dnd.view')) or not public.kl_tenant(b.tenant_id) then return null; end if;
  return public._kl_free_view(b);
end $function$;
-- for the New booking form, before there is a booking
create or replace function public.kl_free_days_for(p_types text[], p_direction text, p_pol text, p_date date, p_party text default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype;
begin
  if not public.is_staff() or not public.can_read_nvocc() or not public.kl_tenant(public.auth_tenant_id()) then return null; end if;
  b.tenant_id := public.auth_tenant_id(); b.direction := p_direction; b.pol := p_pol; b.booking_date := coalesce(p_date, public.kl_local_date(now())); b.booking_party_id := p_party;
  b.container_details := (select jsonb_agg(jsonb_build_object('containerType', t) order by i) from unnest(p_types[1:20]) with ordinality u(t, i));
  return public._kl_free_build(b, '{}');
end $function$;

-- p_rows: [{"key": "20 dry", "clock": "t", "d": 14, "was": 14}]; d null = the standard again. "was" is what the person saw. A number sent unchanged on an old booking is confirmed
create or replace function public.kl_free_days_set(p_booking uuid, p_rows jsonb, p_line integer default null, p_set_line boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; r record; v jsonb; z record; v_me text; v_g text[]; g text; c text;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() and module = 'nvocc' for update;
  if not found or not public.kl_tenant(b.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or public.can('kb.container.use') and public.can_write_nvocc()) then raise exception 'You do not have access to set free days. Ask an Admin to tick it for you.' using errcode = '42501'; end if;
  if public._kl_closed(b.id) and not public.is_admin() then raise exception 'This booking is closed. Only an Admin can change its free days.' using errcode = 'restrict_violation'; end if;
  if p_set_line and p_line not between 0 and 120 then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Nothing to save.' using errcode = 'check_violation'; end if;
  v_me := coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff');
  v_g := array(select x.g from public._kl_free_groups(b) x order by x.o);
  v := b.free_days;
  if v is null then -- an old booking: what it holds is carried over, still not checked
    v := '{}';
    foreach g in array v_g loop foreach c in array array['p', 'o', 't'] loop
      continue when c = 'p' and b.direction <> 'Export';
      select * into z from public._kl_free_days(b.id, g, c);
      v := v || jsonb_build_object(g, coalesce(v -> g, '{}') || jsonb_build_object(c, jsonb_build_object('d', z.days, 's', case when z.src in ('checked', 'agreed') then 'typed' else 'form' end, 'by', z.by_name)));
    end loop; end loop;
  end if;
  for r in select x ->> 'key' k, x ->> 'clock' clock, x ->> 'd' d, x ? 'was' seen, x ->> 'was' was from jsonb_array_elements(p_rows) x loop
    if not (r.k = any (v_g)) then raise exception 'This container type is not on the booking any more. Open the booking again.' using errcode = 'check_violation'; end if;
    if r.clock is null or r.clock not in ('p', 'o', 't') or r.clock = 'p' and b.direction <> 'Export' then raise exception 'There are no such free days on this booking.' using errcode = 'check_violation'; end if;
    if r.d !~ '^\d{1,3}$' or r.d::int > 120 then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if;
    if r.seen and (v -> r.k -> r.clock ->> 'd') is distinct from r.was then raise exception 'Somebody has just changed the free days of % to %. Nothing was saved.', public._kl_group_label(r.k), coalesce(v -> r.k -> r.clock ->> 'd', 'not set') using errcode = 'check_violation'; end if;
    v := jsonb_set(v, array[r.k], coalesce(v -> r.k, '{}') || jsonb_build_object(r.clock, case when r.d is null then '{"s": "none"}'::jsonb else jsonb_build_object('d', r.d::int, 's', 'typed', 'by', v_me, 'on', public.kl_local_date(now())) end));
  end loop;
  v := public._kl_free_build(b, v);
  perform set_config('app.kl_free_days', '1', true);
  update public.bookings set free_days = v, line_free_days = case when p_set_line then p_line else line_free_days end where id = b.id returning * into b;
  perform set_config('app.kl_free_days', '', true);
  return public._kl_free_view(b);
end $function$;
insert into public._functions_before (migration, signature, body) values (3571, 'public.kl_check_free_days(uuid,integer,integer)', pg_get_functiondef('public.kl_check_free_days(uuid,integer,integer)'::regprocedure)) on conflict do nothing;
-- the one-number check of 3561: the customer's days of every type on the booking
create or replace function public.kl_check_free_days(p_booking uuid, p_customer integer, p_line integer default null) returns void language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype;
begin
  if p_customer is null then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  perform public.kl_free_days_set(p_booking, coalesce((select jsonb_agg(jsonb_build_object('key', g.g, 'clock', case when b.direction = 'Export' then 'p' else 't' end, 'd', p_customer)) from public._kl_free_groups(b) g), '[]'), p_line, true);
end $function$;

-- ---------- the standards themselves
create or replace function public.kl_free_standards() returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select case when public.is_staff() and public.can_read_nvocc() and public.kl_tenant(public.auth_tenant_id()) then jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('clock', s.clock, 'group', s.box_group, 'label', public._kl_group_label(s.box_group), 'port', s.port, 'days', s.days, 'from', s.valid_from, 'by', s.set_by_name) order by s.clock, s.box_group nulls first, s.port nulls first, s.valid_from desc)
        from public.kl_free_day_standards s where s.tenant_id = public.auth_tenant_id()), '[]'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('key', x.g, 'label', public._kl_group_label(x.g)) order by x.g) from (select distinct c.size_ft || ' ' || lower(btrim(c.category)) g from public.container_types c where c.tenant_id = public.auth_tenant_id() and c.active and c.pending_by is null and c.size_ft is not null) x), '[]'),
    'ports', coalesce((select jsonb_agg(p order by p) from (select distinct public._kl_port_key(b.pol) p from public.bookings b where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' union select s.port from public.kl_free_day_standards s where s.tenant_id = public.auth_tenant_id()) q where p is not null), '[]')) end
$function$;
create or replace function public.kl_free_standard_save(p_clock text, p_group text, p_port text, p_days integer, p_from date) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_g text := nullif(btrim(p_group), ''); v_p text := case when p_clock = 'o' then public._kl_port_key(p_port) end; v_today date := public.kl_local_date(now());
begin
  if not public.is_admin() or not public.kl_tenant(v_t) then raise exception 'Only an Admin changes the standard free days.' using errcode = '42501'; end if;
  if p_clock is null or p_clock not in ('p', 'o', 't') then raise exception 'Choose which free days these are.' using errcode = 'check_violation'; end if;
  if p_clock <> 'p' and v_g is null then raise exception 'Choose the container type.' using errcode = 'check_violation'; end if;
  if p_clock = 'o' and v_p is null then raise exception 'Choose the origin port.' using errcode = 'check_violation'; end if;
  if v_g is not null and not exists (select 1 from public.container_types c where c.tenant_id = v_t and c.size_ft || ' ' || lower(btrim(c.category)) = v_g) then raise exception 'That container type is not on the list.' using errcode = 'check_violation'; end if;
  if p_days not between 0 and 120 then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if;
  if p_from is null or p_from < v_today then raise exception 'A new standard starts today or later. Bookings made before keep theirs.' using errcode = 'check_violation'; end if;
  if p_from > v_today + 366 then raise exception 'That date is more than a year away. Check the year.' using errcode = 'check_violation'; end if;
  insert into public.kl_free_day_standards (tenant_id, clock, box_group, port, days, valid_from, set_by, set_by_name) values (v_t, p_clock, v_g, v_p, p_days, p_from, auth.uid(), (select name from public.profiles where id = auth.uid()))
  on conflict (tenant_id, clock, coalesce(box_group, ''), coalesce(port, ''), valid_from) do update set days = excluded.days, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now();
end $function$;
revoke all on function public._kl_free_view(public.bookings) from public, anon, authenticated;
revoke all on function public.kl_free_days(uuid), public.kl_free_days_for(text[], text, text, date, text), public.kl_free_days_set(uuid, jsonb, integer, boolean), public.kl_free_standards(), public.kl_free_standard_save(text, text, text, integer, date) from public, anon;
grant execute on function public.kl_free_days(uuid), public.kl_free_days_for(text[], text, text, date, text), public.kl_free_days_set(uuid, jsonb, integer, boolean), public.kl_free_standards(), public.kl_free_standard_save(text, text, text, integer, date) to authenticated;

-- the CRO prints its own type's number; another number typed on the CRO is the booking's number from then on
select pg_temp.swap(3571, 'public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)', $a$  select * into v_old from public.cro_documents$a$, $b$  if p_free_days not between 0 and 120 then raise exception 'Free days must be from 0 to 120.' using errcode = 'check_violation'; end if; -- 3571
  p_free_days := coalesce(p_free_days, (select z.days from public._kl_free_days(b.id, public._kl_box_group(b.tenant_id, p_size_group), 'p') z));
  select * into v_old from public.cro_documents$b$);
select pg_temp.swap(3571, 'public.kl_issue_cro(uuid,text,integer,uuid,date,text,integer)', $a$  return v_id;$a$, $b$  perform public._kl_free_from_cro(b.id, p_size_group, p_free_days);
  return v_id;$b$);
create or replace function public._kl_free_from_cro(p_booking uuid, p_size text, p_days integer) returns void language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; g text;
begin
  select * into b from public.bookings where id = p_booking;
  g := public._kl_box_group(b.tenant_id, p_size);
  if b.free_days is null or p_days is null or b.free_days -> g is null or (b.free_days -> g -> 'p' ->> 'd')::int is not distinct from p_days then return; end if;
  perform set_config('app.kl_free_days', '1', true);
  update public.bookings set free_days = jsonb_set(free_days, array[g, 'p'], jsonb_build_object('d', p_days, 's', 'typed', 'by', coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Staff') || ', on the CRO', 'on', public.kl_local_date(now()))) where id = b.id;
  perform set_config('app.kl_free_days', '', true);
end $function$;
revoke all on function public._kl_free_from_cro(uuid, text, integer) from public, anon, authenticated;

-- ---------- the clock that is billed (exports p, imports t) reads these numbers. No number = no last day and nothing to bill, never a guess
select pg_temp.swap(3571, 'public._kl_box_clock(uuid)', 'select distinct on (bc.container_id) bc.container_id cid,', $b$select distinct on (bc.container_id) public._kl_box_group(b.tenant_id, coalesce(bc.size_group, public.kl_size_group(c.size, c.container_type))) grp,
        -- the empty pick-up clock is for our own containers only
        b.direction <> 'Export' or coalesce(btrim(c.owner), '') = '' or c.owner ~* '\mkinetic\M' own, bc.container_id cid,$b$);
select pg_temp.swap(3571, 'public._kl_box_clock(uuid)', $a$case when b.direction = 'Export' then public._kl_box_date(b.id, x.cid, x.cno, 'gate_out')$a$, $b$case when not x.own then null when b.direction = 'Export' then public._kl_box_date(b.id, x.cid, x.cno, 'gate_out')$b$);
do $p$
declare d text := pg_get_functiondef('public._kl_box_clock(uuid)'::regprocedure); a int := position('      coalesce(
        (select o.free_days from public.dnd_customer_overrides' in d); z int := position(', 0) base_fd' in d);
begin
  if a = 0 or z < a then raise exception '3571: _kl_box_clock is not as expected'; end if;
  d := left(d, a - 1) || $b$      (select y.days from public._kl_free_days(b.id, t.grp, case when b.direction = 'Export' then 'p' else 't' end) y) base_fd$b$ || substr(d, z + length(', 0) base_fd'));
  execute d;
end $p$;
select pg_temp.swap(3571, 'public._kl_box_clock(uuid)', 'g.wd, greatest(g.fd - g.used, 0)::int,', 'g.wd, case when g.fd is not null then greatest(g.fd - g.used, 0) end::int,');

select pg_temp.swap(3571, 'public.kl_raise_detention(uuid,uuid,date)', 'if not public._kl_free_days_checked(p_booking) then', $b$if k.free_days is null then raise exception 'The free days of % are not set. Type them on the booking''s Container info first.', k.container_no using errcode = 'restrict_violation'; end if;
  if not public._kl_free_ok(p_booking, p_container) then$b$);
select pg_temp.swap(3571, 'public.kl_customer_box_clock(uuid)', 'cross join (select public._kl_free_days_checked(p_booking) ok) z', 'cross join lateral (select public._kl_free_ok(p_booking, k.container_id) ok) z');
select pg_temp.swap(3571, 'public.kl_customer_boxes_with_me()', '(select public._kl_free_days_checked(b.id) ok) z', '(select public._kl_free_ok(b.id, k.container_id) ok) z');
select pg_temp.swap(3571, 'public.portal_free_day_alerts()', ' and public._kl_free_days_checked(x.id) loop', ' loop');
select pg_temp.swap(3571, 'public.portal_free_day_alerts()', 'and c.first_charge_date - v_today <= 3', 'and public._kl_free_ok(b.id, c.container_id) and c.first_charge_date - v_today <= 3');
select pg_temp.swap(3571, 'public._kl_close_state(uuid)', $a$    if k.chargeable_days > k.billed then$a$, $b$    if k.free_days is null then blockers := blockers || format('the free days of %s are not set', k.container_no); end if;
    if k.chargeable_days > k.billed then$b$);
select pg_temp.swap(3571, 'public._kl_close_state(uuid)', 'select c.container_id, c.container_no, c.chargeable_days,', 'select c.container_id, c.container_no, c.free_days, c.chargeable_days,');

-- the first day after the free days; held days do not count
create or replace function public._kl_first_charge(p_start date, p_free integer, p_held date[]) returns date language sql immutable set search_path to 'public' as $function$
  select case when p_start is null or p_free is null then null when coalesce(cardinality(p_held), 0) = 0 then p_start + p_free
    else (select min(d)::date from generate_series(p_start + p_free, p_start + p_free + 61, interval '1 day') d where d::date <> all (p_held) and public._kl_count_days(p_start, d::date, p_held) > p_free) end
$function$;
revoke all on function public._kl_first_charge(date, integer, date[]) from public, anon, authenticated;

-- ---------- an export's other two clocks: at the port after gate-in until it is loaded, and at destination from the discharge until the empty is back
create or replace function public._kl_export_clocks(p_booking uuid) returns table(container_id uuid, clock text, start date, stop date, used integer, free integer, src text) language sql stable security definer set search_path to 'public' as $function$
  with x as (select q.container_id cid, public._kl_box_group(b.tenant_id, q.size_group) g, q.d, q.back_on, public._kl_held_days(b.id, q.container_id) held, b.id
      from public.bookings b cross join lateral public._kl_boxes(b.tenant_id, array[b.id]) q where b.id = p_booking and b.direction = 'Export' and not q.old_erp),
  c as (select cid, g, held, id, 'o' k, (d ->> 'gate_in')::date s, least((d ->> 'vessel_load')::date, (d ->> 'vessel_sailed')::date, (d ->> 'tranship')::date, (d ->> 'discharge')::date) e from x
        union all select cid, g, held, id, 't', (d ->> 'discharge')::date, coalesce((d ->> 'empty_return')::date, back_on) from x)
  select c.cid, c.k, c.s, c.e, public._kl_count_days(c.s, coalesce(c.e, public.kl_local_date(now())), c.held), z.days, z.src from c cross join lateral public._kl_free_days(c.id, c.g, c.k) z where c.s is not null
$function$;
revoke all on function public._kl_export_clocks(uuid) from public, anon, authenticated;

-- the DO desk offers the last free day as the DO's validity: only a number somebody has given. The agent abroad sees the days at destination, never the days before gate-in
select pg_temp.swap(3571, 'public.kl_do_board()', 'if k.first_charge_date is not null then free_till', 'if k.first_charge_date is not null and public._kl_free_ok(r.id, k.container_id) then free_till');
select pg_temp.swap(3571, 'public.kl_agent_boxes_at_my_port()', '(select k.free_left - k.chargeable_days from public.kl_box_clock(b.id) k where k.container_id = c.id) end', $b$
           case when b.direction = 'Export' then (select e.free - e.used from public._kl_export_clocks(b.id) e where e.container_id = c.id and e.clock = 't' and e.stop is null and e.src not in ('form', 'none'))
                else (select k.free_left - k.chargeable_days from public.kl_box_clock(b.id) k where k.container_id = c.id and public._kl_free_ok(b.id, c.id)) end end$b$);

-- ---------- MNR shows the clock that is running now, and says which. The billed one stays in "owed" once it has stopped
select pg_temp.swap(3571, 'public._kl_mnr_boxes(uuid,uuid)', $a$  cl as materialized (select b.id bid, c.* from b cross join lateral public._kl_box_clock(b.id) c where exists (select 1 from bx where bx.booking_id = b.id and bx.d ?| array['discharge', 'port_in', 'gate_out'])),$a$,
$b$  bc as materialized (select b.id bid, b.direction dir, c.* from b cross join lateral public._kl_box_clock(b.id) c where exists (select 1 from bx where bx.booking_id = b.id and bx.d ?| array['discharge', 'port_in', 'gate_out', 'gate_in'])),
  -- exports: abroad first, then the empty not gated in yet, then the port. Imports have one clock
  cl as materialized (
    select distinct on (z.bid, z.container_id) z.* from (
      select bc.bid, bc.container_id, bc.clock_start, bc.clock_end, bc.days_used, bc.free_days, bc.waived_days, bc.chargeable_days, bc.first_charge_date, case when bc.dir = 'Export' then 'p' else 't' end clock, true billed, 2 rank from bc where bc.dir <> 'Export' or bc.clock_end is null and bc.clock_start is not null
      union all select b.id, e.container_id, e.start, e.stop, e.used, e.free, 0, greatest(e.used - e.free, 0), public._kl_first_charge(e.start, e.free, public._kl_held_days(b.id, e.container_id)), e.clock, false, case e.clock when 't' then 1 else 3 end
        from b cross join lateral public._kl_export_clocks(b.id) e where b.direction = 'Export' and e.stop is null) z order by z.bid, z.container_id, z.rank),$b$);
select pg_temp.swap(3571, 'public._kl_mnr_boxes(uuid,uuid)', $a$'free_checked', public._kl_free_days_checked(b.id), 'free_checked_by', b.free_days_checked_by, 'line_free_days', b.line_free_days,$a$, $b$'line_free_days', b.line_free_days,$b$);
select pg_temp.swap(3571, 'public._kl_mnr_boxes(uuid,uuid)', $a$ei.direction = case when b.direction = 'Import' then 'in' else 'out' end))$a$, $b$ei.direction = case when b.direction = 'Import' then 'in' else 'out' end))
      || jsonb_build_object('clock', cl.clock, 'free_src', case when cl.clock is not null then (select y.src from public._kl_free_days(b.id, public._kl_box_group(b.tenant_id, bx.size_group), cl.clock) y) end,
         -- only the clock we bill has to be checked by a person
         'free_checked', not coalesce(cl.billed, false) or public._kl_free_ok(b.id, bx.container_id),
         'owed', (select bc.chargeable_days from bc where bc.bid = b.id and bc.container_id = bx.container_id and bc.dir = 'Export' and bc.clock_end is not null and bc.chargeable_days > 0))$b$);
select pg_temp.swap(3571, 'public._kl_mnr_boxes(uuid,uuid)', 'cl.free_days > 0', 'cl.free_days is not null', 3); -- 0 typed by a person is 0, not "not set"

-- ---------- notices say what has to happen: gate in, load, or come back
insert into public._functions_before (migration, signature, body) values (3571, 'public._kl_boxes_due(uuid,integer)', pg_get_functiondef('public._kl_boxes_due(uuid,integer)'::regprocedure)) on conflict do nothing;
drop function public._kl_boxes_due(uuid, integer);
create function public._kl_boxes_due(p_tenant uuid, p_within integer) returns table(booking_id uuid, ref text, customer text, clock text, day date, left_days integer, n integer, nos text, checked boolean) language sql stable security definer set search_path to 'public' as $function$
  select x.booking_id, x.ref, x.customer, x.clock, x.last_day, x.last_day - public.kl_local_date(now()), count(*)::int, string_agg(x.no, ', ' order by x.no), bool_and(coalesce(x.free_src, '') <> 'form')
    from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) x(booking_id uuid, ref text, customer text, clock text, no text, last_day date, "left" integer, back boolean, free_src text)
   where not x.back and x."left" is not null and x.last_day - public.kl_local_date(now()) <= p_within
     and x.last_day >= coalesce((select (s.value #>> '{}')::date from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'box_notices_from'), '-infinity')
   group by 1, 2, 3, 4, 5
$function$;
revoke all on function public._kl_boxes_due(uuid, integer) from public, anon, authenticated;
select pg_temp.swap(3571, 'public.kl_box_warnings()', $a$case when r.direction = 'Export' then ' to gate in within ' else ' to come back within ' end$a$, $b$case r.clock when 'p' then ' to gate in within ' when 'o' then ' to be loaded within ' else ' to come back within ' end$b$);
select pg_temp.swap(3571, 'public.kl_box_warnings()', $a$case when r.direction = 'Export' then ' must gate in today: ' else ' must come back today: ' end$a$, $b$case r.clock when 'p' then ' must gate in today: ' when 'o' then ' on the last free day at the port today: ' else ' must come back today: ' end$b$);
select pg_temp.swap(3571, 'public.kl_box_warnings()', $a$r.booking_id::text || ':' || r.day || ':' || v_stage$a$, $b$r.booking_id::text || ':' || case when r.clock = 'o' then 'o:' else '' end || r.day || ':' || v_stage$b$);
select pg_temp.swap(3571, 'public.kl_box_warnings()', $a$'The form filled in ' || r.free_days || ' days; say if that is right for this customer.' else 'No free days are filled in.'$a$, $b$'The booking holds ' || r.free_days || ' days; say if that is right for this customer.' else 'No free days are set for this container type and port.'$b$);
-- the number of the running clock, by the container's own type
insert into public._functions_before (migration, signature, body) values (3571, 'public._kl_free_not_checked(uuid)', pg_get_functiondef('public._kl_free_not_checked(uuid)'::regprocedure)) on conflict do nothing;
create or replace function public._kl_free_not_checked(p_tenant uuid) returns table(booking_id uuid, ref text, customer text, n integer, since date, free_days integer) language sql stable security definer set search_path to 'public' as $function$
  select x.booking_id, x.ref, x.customer, count(*)::int, min(x.start), min(x.box_free)
    from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) x(booking_id uuid, ref text, customer text, start date, back boolean, free_checked boolean, box_free integer)
   where not x.back and x.start is not null and not x.free_checked and x.start >= coalesce((select (s.value #>> '{}')::date from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'box_notices_from'), '-infinity') - 30 group by 1, 2, 3
$function$;

insert into public._functions_before (migration, signature, body) values (3571, '(done)', 'select 1');
